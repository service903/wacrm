// ============================================================
// Online store order messages - the server side.
//
// handleStoreWebhook: a shop's order webhook > event log row > the
// WhatsApp template the business chose (find or create the contact and
// chat, tag the contact, send).
// sendDueCartReminders: called by the scheduled automations job to
// send abandoned cart reminders whose wait is over.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { addContactTags, resolveAuditUserId } from '@/lib/api/v1/contacts'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  DEFAULT_CART_DELAY_MINUTES,
  buildTemplateValues,
  isWooPing,
  normalizeStorePhone,
  parseStoreWebhook,
  sanitizeRules,
  signatureHeader,
  topicHeader,
  verifyStoreSignature,
  type EventRule,
  type StoreEvent,
  type StoreOrder,
  type StorePlatform,
} from '@/lib/stores/orders'

export interface StoreConnectionRow {
  id: string
  account_id: string
  platform: StorePlatform
  name: string
  token: string
  secret: string | null
  enabled: boolean
  country_code: string
  tag_name: string | null
  rules: unknown
}

export const DEFAULT_STORE_TAG: Record<StorePlatform, string> = {
  shopify: 'Shopify customer',
  woocommerce: 'WooCommerce customer',
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 500)
}

export interface WebhookOutcome {
  status: number
  body: Record<string, unknown>
}

export async function handleStoreWebhook(args: {
  token: string
  headers: Headers
  rawBody: string
}): Promise<WebhookOutcome> {
  const db = supabaseAdmin()
  const { data: conn } = await db
    .from('store_connections')
    .select('id, account_id, platform, name, token, secret, enabled, country_code, tag_name, rules')
    .eq('token', args.token)
    .maybeSingle()
  if (!conn) return { status: 404, body: { error: 'Unknown store link' } }
  const connection = conn as StoreConnectionRow

  // WooCommerce checks the address with an unsigned ping when the webhook is saved.
  if (connection.platform === 'woocommerce' && isWooPing(args.rawBody)) {
    return { status: 200, body: { ok: true } }
  }

  let secret = ''
  try {
    secret = connection.secret ? decrypt(connection.secret) : ''
  } catch {
    secret = ''
  }
  if (!secret) {
    await db
      .from('store_connections')
      .update({ last_error: 'Add the signing secret in Settings > Online store.' })
      .eq('id', connection.id)
    return { status: 401, body: { error: 'Signing secret not set' } }
  }
  const signature = args.headers.get(signatureHeader(connection.platform))
  if (!verifyStoreSignature(args.rawBody, secret, signature)) {
    await db
      .from('store_connections')
      .update({ last_error: 'A message arrived with a wrong signature. Check the signing secret.' })
      .eq('id', connection.id)
    return { status: 401, body: { error: 'Invalid signature' } }
  }

  if (!connection.enabled) return { status: 200, body: { ok: true, ignored: 'paused' } }

  let body: unknown
  try {
    body = JSON.parse(args.rawBody)
  } catch {
    return { status: 400, body: { error: 'Invalid JSON' } }
  }

  const parsed = parseStoreWebhook({
    platform: connection.platform,
    topic: args.headers.get(topicHeader(connection.platform)) ?? '',
    body,
    source: args.headers.get('x-wc-webhook-source'),
  })
  await db
    .from('store_connections')
    .update({ last_event_at: new Date().toISOString(), last_error: null })
    .eq('id', connection.id)
  if (!parsed || !parsed.order.externalId) return { status: 200, body: { ok: true, ignored: 'topic' } }

  const rules = sanitizeRules(connection.rules, connection.platform)
  await processEvent(db, connection, parsed.event, parsed.order, rules[parsed.event])
  return { status: 200, body: { ok: true } }
}

function eventRow(connection: StoreConnectionRow, event: StoreEvent, order: StoreOrder) {
  return {
    account_id: connection.account_id,
    connection_id: connection.id,
    external_id: order.externalId,
    event,
    order_number: order.orderNumber || null,
    customer_name: order.customerName || null,
    phone: order.phone,
    total: order.total || null,
    data: order,
  }
}

async function processEvent(
  db: SupabaseClient,
  connection: StoreConnectionRow,
  event: StoreEvent,
  order: StoreOrder,
  rule: EventRule | undefined,
): Promise<void> {
  // An order placed from a checkout ends that checkout's cart reminder.
  if (event === 'order_placed' && order.checkoutToken) {
    await skipPendingCart(db, connection.id, order.checkoutToken, 'The customer placed the order.')
  }

  if (event === 'abandoned_cart') {
    if (order.completed) {
      await skipPendingCart(db, connection.id, order.externalId, 'The customer placed the order.')
      return
    }
    if (!rule?.enabled) return
    const { data: existing } = await db
      .from('store_events')
      .select('id, status')
      .eq('connection_id', connection.id)
      .eq('external_id', order.externalId)
      .eq('event', 'abandoned_cart')
      .maybeSingle()
    if (existing) {
      // Later checkout updates often add the phone number: keep the newest details.
      if (existing.status === 'pending') {
        await db
          .from('store_events')
          .update({ ...eventRow(connection, event, order), updated_at: new Date().toISOString() })
          .eq('id', existing.id)
      }
      return
    }
    const delay = rule.delayMinutes ?? DEFAULT_CART_DELAY_MINUTES
    await db.from('store_events').upsert(
      { ...eventRow(connection, event, order), run_at: new Date(Date.now() + delay * 60_000).toISOString() },
      { onConflict: 'connection_id,external_id,event', ignoreDuplicates: true },
    )
    return
  }

  // Shops resend webhooks, so the unique key makes each event send once.
  const { data: inserted, error } = await db
    .from('store_events')
    .upsert(eventRow(connection, event, order), {
      onConflict: 'connection_id,external_id,event',
      ignoreDuplicates: true,
    })
    .select('id')
  if (error) {
    console.error('[stores] saving the event failed:', error)
    return
  }
  const row = inserted?.[0]
  if (!row) return

  if (!rule?.enabled) {
    await finish(db, row.id as string, { status: 'skipped', detail: 'No WhatsApp message is set for this event.' })
    return
  }
  await sendForEvent(db, connection, row.id as string, order, rule)
}

async function skipPendingCart(db: SupabaseClient, connectionId: string, checkoutToken: string, detail: string) {
  await db
    .from('store_events')
    .update({ status: 'skipped', detail, run_at: null, updated_at: new Date().toISOString() })
    .eq('connection_id', connectionId)
    .eq('external_id', checkoutToken)
    .eq('event', 'abandoned_cart')
    .eq('status', 'pending')
}

async function finish(
  db: SupabaseClient,
  id: string,
  patch: {
    status: 'sent' | 'skipped' | 'failed'
    detail?: string | null
    contact_id?: string | null
    conversation_id?: string | null
  },
) {
  await db
    .from('store_events')
    .update({ ...patch, run_at: null, updated_at: new Date().toISOString() })
    .eq('id', id)
}

async function sendForEvent(
  db: SupabaseClient,
  connection: StoreConnectionRow,
  eventId: string,
  order: StoreOrder,
  rule: EventRule,
): Promise<void> {
  const phone = normalizeStorePhone(order.phone, connection.country_code)
  if (!phone) {
    await finish(db, eventId, { status: 'skipped', detail: 'The order has no phone number.' })
    return
  }
  if (isBlocked(await getAccountAccessState(db, connection.account_id))) {
    await finish(db, eventId, { status: 'skipped', detail: 'The CRM account is paused.' })
    return
  }

  let contactId: string | null = null
  let conversationId: string | null = null
  try {
    const resolved = await resolveConversationByPhone(db, connection.account_id, phone, order.customerName || null)
    contactId = resolved.contactId
    conversationId = resolved.conversationId

    try {
      const auditUserId = await resolveAuditUserId(db, connection.account_id)
      const tag = connection.tag_name?.trim() || DEFAULT_STORE_TAG[connection.platform]
      await addContactTags(db, connection.account_id, auditUserId, contactId, [tag])
      if (order.email) {
        await db
          .from('contacts')
          .update({ email: order.email })
          .eq('id', contactId)
          .is('email', null)
      }
    } catch (err) {
      // A missing tag must not stop the customer's message.
      console.warn('[stores] tagging the contact failed:', errorText(err))
    }

    const values = buildTemplateValues(rule, order, connection.name)
    await sendMessageToConversation(db, connection.account_id, {
      conversationId,
      messageType: 'template',
      templateName: rule.templateName,
      templateLanguage: rule.language,
      templateParams: values.body,
      templateMessageParams: values,
    })
    await finish(db, eventId, { status: 'sent', detail: null, contact_id: contactId, conversation_id: conversationId })
  } catch (err) {
    const detail = errorText(err)
    await finish(db, eventId, { status: 'failed', detail, contact_id: contactId, conversation_id: conversationId })
    await db.from('store_connections').update({ last_error: detail }).eq('id', connection.id)
  }
}

/**
 * Send abandoned cart reminders whose wait is over. Run by the scheduled
 * automations job. Claims each row first (clears run_at) so two
 * overlapping runs never send the same reminder twice.
 */
export async function sendDueCartReminders(limit = 25): Promise<number> {
  const db = supabaseAdmin()
  const { data: due, error } = await db
    .from('store_events')
    .select('id, connection_id, data')
    .eq('status', 'pending')
    .eq('event', 'abandoned_cart')
    .lte('run_at', new Date().toISOString())
    .order('run_at', { ascending: true })
    .limit(limit)
  // A missing table (migration 075 not run yet) just means nothing to send.
  if (error || !due || due.length === 0) return 0

  let sent = 0
  for (const row of due) {
    const { data: claimed } = await db
      .from('store_events')
      .update({ run_at: null, updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('status', 'pending')
      .not('run_at', 'is', null)
      .select('id')
    if (!claimed || claimed.length === 0) continue

    const { data: conn } = await db
      .from('store_connections')
      .select('id, account_id, platform, name, token, secret, enabled, country_code, tag_name, rules')
      .eq('id', row.connection_id)
      .maybeSingle()
    if (!conn) continue
    const connection = conn as StoreConnectionRow
    const rule = sanitizeRules(connection.rules, connection.platform).abandoned_cart
    if (!connection.enabled || !rule?.enabled) {
      await finish(db, row.id as string, { status: 'skipped', detail: 'Cart reminders are switched off.' })
      continue
    }
    await sendForEvent(db, connection, row.id as string, row.data as StoreOrder, rule)
    sent++
  }
  return sent
}
