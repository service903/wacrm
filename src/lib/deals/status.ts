// ============================================================
// "What's my status?" (migration 086). Server only.
//
//   dispatchInboundToStatus  the customer typed the keyword: reply with
//                            their open deals
//   runDealStatusUpdates     the 5 minute job: tell customers their
//                            deal reached a marked stage
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { matchesKeyword, normalizeKeyword } from '@/lib/catalog/catalog'
import { pendingDocumentsByDeal } from '@/lib/documents/checklists'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

export const DEFAULT_KEYWORDS = ['status']
const MAX_KEYWORDS = 10
/** Won deals still show in the reply for this long after they were won. */
const WON_SHOWN_DAYS = 30
/** Moves are sent after this pause, so several quick moves send one message. */
const SETTLE_MS = 2 * 60_000
/** Moves older than this are not sent any more. */
const STALE_MS = 3 * 86_400_000

export interface StatusSettings {
  account_id: string
  bot_enabled: boolean
  keywords: string[]
  updates_enabled: boolean
  template_name: string | null
  template_language: string | null
}

export function cleanKeywords(raw: unknown): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null
  if (!list) return null
  const out: string[] = []
  for (const v of list) {
    const k = String(v).trim().slice(0, 40)
    if (k && normalizeKeyword(k) && !out.some((o) => normalizeKeyword(o) === normalizeKeyword(k))) out.push(k)
  }
  return out.length >= 1 && out.length <= MAX_KEYWORDS ? out : null
}

export function normalizeStatusSettings(row: Record<string, unknown> | null, accountId: string): StatusSettings {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return {
    account_id: accountId,
    bot_enabled: row?.bot_enabled === true,
    keywords: cleanKeywords(row?.keywords) ?? DEFAULT_KEYWORDS,
    updates_enabled: row?.updates_enabled === true,
    template_name: str(row?.template_name),
    template_language: str(row?.template_language),
  }
}

export function parseStatusSettings(body: Record<string, unknown>): { settings: Omit<StatusSettings, 'account_id'> } | { error: string } {
  const keywords = cleanKeywords(body.keywords)
  if (!keywords) return { error: 'Add 1 to 10 keywords, separated by commas.' }
  const tpl = typeof body.template_name === 'string' ? body.template_name.trim().slice(0, 512) : ''
  const lang = typeof body.template_language === 'string' ? body.template_language.trim().slice(0, 20) : ''
  return {
    settings: {
      bot_enabled: body.bot_enabled === true,
      keywords,
      updates_enabled: body.updates_enabled === true,
      template_name: tpl || null,
      template_language: tpl ? lang || null : null,
    },
  }
}

export async function loadStatusSettings(db: SupabaseClient, accountId: string): Promise<StatusSettings> {
  const { data } = await db.from('status_settings').select('*').eq('account_id', accountId).maybeSingle()
  return normalizeStatusSettings((data as Record<string, unknown> | null) ?? null, accountId)
}

// ------------------------------------------------------------
// Text
// ------------------------------------------------------------

export interface CustomerDeal {
  /** Required documents still missing (migration 087). */
  pendingDocs?: string[]
  title: string
  status: string | null
  stage: string
  note: string | null
  expected: string | null
}

function formatDay(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${d} ${months[m - 1]} ${y}`
}

function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there'
}

/** "Documents received. Next: filing on Friday" */
export function updateText(stage: string, note: string | null): string {
  const s = stage.trim().replace(/[.\s]+$/, '')
  const n = (note ?? '').trim().replace(/[\r\n]+/g, ' ')
  return n ? `${s}. Next: ${n.replace(/[.\s]+$/, '')}` : s
}

/** The reply to "status". WhatsApp formatting: *bold*. */
export function statusReply(name: string | null, deals: CustomerDeal[], business: string): string {
  const hi = `Hi ${firstName(name)},`
  if (deals.length === 0) {
    return `${hi} we could not find an open request for this number. Our team will get back to you shortly.`
  }
  const blocks = deals.map((d) => {
    const lines = [`*${d.title.trim()}*`]
    if (d.status === 'won') lines.push('Status: Completed ✅')
    else lines.push(`Status: ${d.stage}`)
    if (d.note?.trim() && d.status !== 'won') lines.push(`Next: ${d.note.trim()}`)
    if (d.pendingDocs?.length && d.status !== 'won') lines.push(`Documents still needed: ${d.pendingDocs.slice(0, 8).join(', ')}${d.pendingDocs.length > 8 ? '…' : ''}`)
    if (d.expected && d.status !== 'won') lines.push(`Expected by: ${formatDay(d.expected)}`)
    return lines.join('\n')
  })
  const intro = deals.length === 1 ? `${hi} here is the latest on your request:` : `${hi} here is the latest on your requests:`
  const end = `Reply here if you have any questions${business ? `. ${business}` : ''}`
  return [intro, ...blocks, end].join('\n\n')
}

// ------------------------------------------------------------
// Data
// ------------------------------------------------------------

type DealRow = {
  id: string
  title: string
  status: string | null
  customer_note: string | null
  expected_close_date: string | null
  updated_at: string | null
  stage: { name: string; customer_label: string | null } | { name: string; customer_label: string | null }[] | null
}

function stageLabel(stage: DealRow['stage']): string {
  const s = Array.isArray(stage) ? stage[0] : stage
  return (s?.customer_label?.trim() || s?.name?.trim() || 'In progress').slice(0, 80)
}

/** The deals a customer may see: open ones, and ones won in the last 30 days. */
export async function customerDeals(db: SupabaseClient, accountId: string, contactId: string, now = new Date()): Promise<CustomerDeal[]> {
  const { data } = await db
    .from('deals')
    .select('id, title, status, customer_note, expected_close_date, updated_at, stage:pipeline_stages(name, customer_label)')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .neq('status', 'lost')
    .order('updated_at', { ascending: false })
    .limit(20)
  const wonSince = now.getTime() - WON_SHOWN_DAYS * 86_400_000
  const shown = ((data ?? []) as unknown as DealRow[])
    .filter((d) => d.status !== 'won' || Date.parse(d.updated_at ?? '') >= wonSince)
    .slice(0, 5)
  const docs = await pendingDocumentsByDeal(db, shown.filter((d) => d.status !== 'won').map((d) => d.id)).catch(() => new Map<string, string[]>())
  return shown.map((d) => ({
      pendingDocs: docs.get(d.id),
      title: d.title,
      status: d.status,
      stage: stageLabel(d.stage),
      note: d.customer_note,
      expected: d.expected_close_date,
    }))
}

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

// ------------------------------------------------------------
// 1. The keyword
// ------------------------------------------------------------

/**
 * Called by the webhook for customer messages no bot menu took. Answers
 * the status keyword when the business switched it on. Returns true when
 * it answered, so keyword automations and the AI reply stay quiet.
 * Never throws.
 */
export async function dispatchInboundToStatus(args: {
  accountId: string
  conversationId: string
  contactId: string
  text: string
}): Promise<boolean> {
  if (!args.text.trim() || args.text.length > 60) return false
  const db = supabaseAdmin()
  try {
    const { data, error } = await db.from('status_settings').select('*').eq('account_id', args.accountId).maybeSingle()
    if (error || !data) return false
    const settings = normalizeStatusSettings(data as Record<string, unknown>, args.accountId)
    if (!settings.bot_enabled || !matchesKeyword(args.text, settings.keywords)) return false

    const { data: contact } = await db.from('contacts').select('name').eq('id', args.contactId).maybeSingle()
    const deals = await customerDeals(db, args.accountId, args.contactId)
    const text = statusReply((contact as { name?: string | null } | null)?.name ?? null, deals, await businessName(db, args.accountId))
    await sendMessageToConversation(db, args.accountId, {
      conversationId: args.conversationId,
      messageType: 'text',
      contentText: text,
    })
    return true
  } catch (err) {
    console.error('[status] reply failed:', err)
    return false
  }
}

// ------------------------------------------------------------
// 2. Stage updates
// ------------------------------------------------------------

/** Updates go out between 8 am and 9 pm India time. */
export function isUpdateHour(now = new Date()): boolean {
  const h = new Date(now.getTime() + 5.5 * 3_600_000).getUTCHours()
  return h >= 8 && h < 21
}

interface QueueRow {
  id: string
  account_id: string
  deal_id: string
  stage_id: string | null
  created_at: string
}

/**
 * Of the waiting moves, the ones to send (the latest per deal, once it
 * has settled) and the ones to drop (replaced by a later move, or too
 * old). Rows that have not settled yet are left for the next run.
 */
export function planQueue(rows: QueueRow[], now: Date): { send: QueueRow[]; skip: { row: QueueRow; reason: string }[] } {
  const latest = new Map<string, QueueRow>()
  for (const r of rows) {
    const cur = latest.get(r.deal_id)
    if (!cur || r.created_at > cur.created_at) latest.set(r.deal_id, r)
  }
  const send: QueueRow[] = []
  const skip: { row: QueueRow; reason: string }[] = []
  for (const r of rows) {
    const age = now.getTime() - Date.parse(r.created_at)
    const newest = latest.get(r.deal_id)!
    if (newest.id !== r.id) skip.push({ row: r, reason: 'A later move replaced it.' })
    else if (age > STALE_MS) skip.push({ row: r, reason: 'Too old to send.' })
    else if (age >= SETTLE_MS) send.push(r)
  }
  return { send, skip }
}

async function finish(db: SupabaseClient, id: string, outcome: 'sent' | 'skipped' | 'failed', error: string | null, now: Date) {
  await db.from('deal_status_updates').update({ outcome, error, done_at: now.toISOString() }).eq('id', id)
}

/** Sends one update. Null when sent, else why not. Never throws. */
export async function sendDealUpdate(db: SupabaseClient, row: QueueRow, settings: StatusSettings): Promise<string | null> {
  try {
    if (isBlocked(await getAccountAccessState(db, row.account_id))) return 'The CRM account is paused.'
    const { data } = await db
      .from('deals')
      .select('id, title, stage_id, contact_id, conversation_id, customer_note, stage:pipeline_stages(name, customer_label, notify_customer), contact:contacts(name, phone)')
      .eq('id', row.deal_id)
      .eq('account_id', row.account_id)
      .maybeSingle()
    const deal = data as unknown as {
      id: string
      title: string
      stage_id: string
      contact_id: string | null
      conversation_id: string | null
      customer_note: string | null
      stage: { name: string; customer_label: string | null; notify_customer: boolean } | null
      contact: { name: string | null; phone: string | null } | null
    } | null
    if (!deal) return 'skip:The deal was deleted.'
    if (deal.stage_id !== row.stage_id) return 'skip:The deal moved on since.'
    if (!deal.stage?.notify_customer) return 'skip:The stage no longer tells the customer.'

    let conversationId = deal.conversation_id
    if (!conversationId) {
      const e164 = normalizeStorePhone(deal.contact?.phone ?? '', '91')
      if (!e164) return 'The customer has no WhatsApp number.'
      conversationId = (await resolveConversationByPhone(db, row.account_id, e164, deal.contact?.name ?? null)).conversationId
    }

    const update = updateText(stageLabel(deal.stage), deal.customer_note)
    const business = await businessName(db, row.account_id)
    const name = firstName(deal.contact?.name)

    if (settings.template_name) {
      let tq = db
        .from('message_templates')
        .select('body_text, language')
        .eq('account_id', row.account_id)
        .eq('name', settings.template_name)
        .eq('status', 'APPROVED')
      if (settings.template_language) tq = tq.eq('language', settings.template_language)
      const { data: tpl } = await tq.limit(1).maybeSingle()
      if (!tpl) return `The template "${settings.template_name}" is not approved yet.`
      const template = tpl as { body_text: string; language: string | null }
      let count = 0
      for (const m of template.body_text.matchAll(/\{\{(\d+)\}\}/g)) count = Math.max(count, Number(m[1]))
      const order = [name, deal.title, update, business]
      const body = Array.from({ length: count }, (_, i) => cleanTemplateValue(order[i] ?? business))
      await sendMessageToConversation(db, row.account_id, {
        conversationId,
        messageType: 'template',
        templateName: settings.template_name,
        templateLanguage: settings.template_language || template.language || 'en',
        templateParams: body,
        templateMessageParams: { body },
      })
      return null
    }

    // No template: a plain message, which WhatsApp allows only within
    // 24 hours of the customer's last message.
    await sendMessageToConversation(db, row.account_id, {
      conversationId,
      messageType: 'text',
      contentText: `Hi ${name}, a quick update on your ${deal.title.trim()}: ${update}.\n\nReply here if you have any questions.`,
    })
    return null
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    if (!settings.template_name && /24|window|re-engage|131047/i.test(message)) {
      return 'The chat has been quiet for more than 24 hours, so WhatsApp needs a template. Choose one in Settings > Deals > Customer updates.'
    }
    return message
  }
}

/** The 5 minute job. Returns how many updates were sent. */
export async function runDealStatusUpdates(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isUpdateHour(now)) return 0
  const { data, error } = await db
    .from('deal_status_updates')
    .select('id, account_id, deal_id, stage_id, created_at')
    .is('done_at', null)
    .order('created_at', { ascending: true })
    .limit(300)
  if (error || !data?.length) return 0 // nothing waiting, or migration 086 not run

  const { send, skip } = planQueue(data as QueueRow[], now)
  for (const s of skip) await finish(db, s.row.id, 'skipped', s.reason, now)

  const settingsCache = new Map<string, StatusSettings>()
  let sent = 0
  for (const row of send) {
    if (!settingsCache.has(row.account_id)) settingsCache.set(row.account_id, await loadStatusSettings(db, row.account_id))
    const settings = settingsCache.get(row.account_id)!
    // Claim first, so two runs never send the same update.
    const { data: claimed } = await db
      .from('deal_status_updates')
      .update({ done_at: now.toISOString() })
      .eq('id', row.id)
      .is('done_at', null)
      .select('id')
      .maybeSingle()
    if (!claimed) continue
    if (!settings.updates_enabled) {
      await finish(db, row.id, 'skipped', 'Customer updates are switched off.', now)
      continue
    }
    const reason = await sendDealUpdate(db, row, settings)
    if (reason === null) {
      await finish(db, row.id, 'sent', null, now)
      sent++
    } else if (reason.startsWith('skip:')) {
      await finish(db, row.id, 'skipped', reason.slice(5), now)
    } else {
      await finish(db, row.id, 'failed', reason, now)
    }
  }
  return sent
}
