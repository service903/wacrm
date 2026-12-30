// ============================================================
// News and updates (migration 098). Server only.
//
//   newNewsToken / newsReadUrl   the public "Read update" link
//   runNewsSends                 the 5 minute job: starts updates whose
//                                time has come and sends them in batches
// ============================================================

import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { hasWhatsApp, loadReminderRecipients, type Recipient } from '@/lib/compliance/reminders'
import { isFeatureEnabled } from '@/lib/features/features'
import { HEX_COLOR_RE, imageType, loadLogo } from '@/lib/invoices/issue'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

export const NEWS_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/

export function newNewsToken(): string {
  return randomBytes(16).toString('base64url')
}

/** The CRM's public address (same rule as pay links). */
function siteBaseUrl(): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : '')
  return base ? base.replace(/\/+$/, '') : null
}

/** The public page an update's button opens, ending in its token. */
export function newsReadUrl(token: string): string | null {
  const base = siteBaseUrl()
  return base ? `${base}/read/${token}` : null
}

/** Every column except the pasted design, which can be large. */
export const NEWS_COLUMNS =
  'id, account_id, title, body, token, tag_ids, template_name, template_language, status, scheduled_at, sent_at, sent_count, failed_count, last_error, library_id, created_at'

/** True when migration 134 (designed pages) has not been run yet. */
export function missingHtmlColumn(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === '42703' || error.code === 'PGRST204') && /body_html|has_html/.test(error.message ?? '')
}

export interface NewsPostRow {
  id: string
  account_id: string
  title: string
  body: string
  token: string
  tag_ids: string[]
  template_name: string | null
  template_language: string | null
  status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled'
  scheduled_at: string | null
  sent_at: string | null
  sent_count: number
  failed_count: number
  last_error: string | null
}

/** Sends per 5 minute run, across all accounts. */
const SENDS_PER_RUN = 80

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

interface Template {
  body_text: string
  language: string | null
  buttons: { type?: string; url?: string }[] | null
}

async function approvedTemplate(db: SupabaseClient, p: NewsPostRow): Promise<Template | null> {
  if (!p.template_name) return null
  let q = db
    .from('message_templates')
    .select('body_text, language, buttons')
    .eq('account_id', p.account_id)
    .eq('name', p.template_name)
    .eq('status', 'APPROVED')
  if (p.template_language) q = q.eq('language', p.template_language)
  const { data } = await q.limit(1).maybeSingle()
  return (data as Template | null) ?? null
}

function variableCount(text: string): number {
  let max = 0
  for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

async function sendOne(db: SupabaseClient, p: NewsPostRow, template: Template, person: Recipient, business: string): Promise<string | null> {
  try {
    const e164 = normalizeStorePhone(person.whatsapp_phone || person.phone || '', '91')
    if (!e164) return 'No WhatsApp number on this contact.'
    const { conversationId } = await resolveConversationByPhone(db, p.account_id, e164, person.name)
    const first = (person.name ?? '').trim().split(/\s+/)[0] || 'there'
    const order = [first, p.title, business]
    const body = Array.from({ length: variableCount(template.body_text) }, (_, i) => cleanTemplateValue(order[i] ?? business))
    // A URL button ending in {{1}} gets the update's token.
    const buttonParams: Record<number, string> = {}
    ;(Array.isArray(template.buttons) ? template.buttons : []).forEach((b, i) => {
      if (String(b?.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(b?.url ?? '')) buttonParams[i] = p.token
    })
    await sendMessageToConversation(db, p.account_id, {
      conversationId,
      messageType: 'template',
      templateName: p.template_name!,
      templateLanguage: p.template_language || template.language || 'en',
      templateParams: body,
      templateMessageParams: { body, ...(Object.keys(buttonParams).length ? { buttonParams } : {}) },
    })
    return null
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300)
  }
}

async function finish(db: SupabaseClient, p: NewsPostRow, now: Date, error: string | null = null): Promise<void> {
  const [{ count: sent }, { count: failed }] = await Promise.all([
    db.from('news_sends').select('id', { count: 'exact', head: true }).eq('post_id', p.id).eq('status', 'sent'),
    db.from('news_sends').select('id', { count: 'exact', head: true }).eq('post_id', p.id).eq('status', 'failed'),
  ])
  await db
    .from('news_posts')
    .update({
      status: 'sent',
      sent_at: now.toISOString(),
      sent_count: sent ?? 0,
      failed_count: failed ?? 0,
      last_error: error,
      updated_at: now.toISOString(),
    })
    .eq('id', p.id)
}

/** The 5 minute job. Returns how many messages were sent. */
export async function runNewsSends(db: SupabaseClient, now = new Date()): Promise<number> {
  // Start updates whose time has come.
  const { error: startError } = await db
    .from('news_posts')
    .update({ status: 'sending', updated_at: now.toISOString() })
    .eq('status', 'scheduled')
    .lte('scheduled_at', now.toISOString())
  if (startError) return 0 // migration 098 not run yet

  const { data: posts } = await db.from('news_posts').select(NEWS_COLUMNS).eq('status', 'sending').order('scheduled_at').limit(20)
  let budget = SENDS_PER_RUN
  let sent = 0
  for (const p of (posts ?? []) as NewsPostRow[]) {
    if (budget <= 0) break
    const blocked = isBlocked(await getAccountAccessState(db, p.account_id))
    if (blocked || !(await isFeatureEnabled(db, p.account_id, 'news'))) continue
    if (!(await hasWhatsApp(db, p.account_id))) {
      await finish(db, p, now, 'WhatsApp is not connected, so nothing was sent.')
      continue
    }

    const template = await approvedTemplate(db, p)
    if (!template) {
      await finish(db, p, now, `The template "${p.template_name}" is not approved yet, so nothing was sent.`)
      continue
    }
    const people = await loadReminderRecipients(db, p.account_id, p.tag_ids)
    const { data: done } = await db.from('news_sends').select('contact_id').eq('post_id', p.id)
    const already = new Set(((done ?? []) as { contact_id: string }[]).map((d) => d.contact_id))
    const waiting = people.filter((person) => !already.has(person.id))
    const business = await businessName(db, p.account_id)

    for (const person of waiting) {
      if (budget <= 0) break
      // Claim: the unique (post, contact) row means nobody is sent twice.
      const { data: claimed } = await db
        .from('news_sends')
        .insert({ account_id: p.account_id, post_id: p.id, contact_id: person.id })
        .select('id')
        .maybeSingle()
      const sendId = (claimed as { id: string } | null)?.id
      if (!sendId) continue
      budget--
      const reason = await sendOne(db, p, template, person, business)
      await db
        .from('news_sends')
        .update({ status: reason ? 'failed' : 'sent', error: reason, updated_at: new Date().toISOString() })
        .eq('id', sendId)
      if (!reason) sent++
    }
    if (budget > 0 || waiting.length === 0) await finish(db, p, now, people.length ? null : 'No clients have the chosen tags.')
  }
  return sent
}

export interface NewsReaderData {
  title: string
  body: string
  /** A pasted design, shown in a locked frame instead of the text. */
  html: string | null
  business: string
  date: string | null
  logo: string | null
  brandColor: string | null
}

/** What the public /read/<token> page shows, or null (bad token, draft, or the account is paused). */
export async function loadNewsForReader(db: SupabaseClient, token: string): Promise<NewsReaderData | null> {
  if (!NEWS_TOKEN_RE.test(token)) return null
  const columns = 'account_id, title, body, status, sent_at, scheduled_at'
  let res: { data: unknown; error: { code?: string; message?: string } | null } = await db
    .from('news_posts')
    .select(`${columns}, body_html`)
    .eq('token', token)
    .maybeSingle()
  if (missingHtmlColumn(res.error)) res = await db.from('news_posts').select(columns).eq('token', token).maybeSingle()
  const p = res.data as { account_id: string; title: string; body: string; body_html?: string | null; status: string; sent_at: string | null; scheduled_at: string | null } | null
  if (!p || p.status === 'draft' || p.status === 'cancelled') return null
  if (isBlocked(await getAccountAccessState(db, p.account_id))) return null
  const { data: s } = await db.from('invoice_settings').select('*').eq('account_id', p.account_id).maybeSingle()
  const brand = (s as { brand_color?: string | null } | null)?.brand_color ?? null
  const logo = await loadLogo(db, p.account_id).catch(() => null)
  return {
    title: p.title,
    body: p.body,
    html: p.body_html ?? null,
    business: await businessName(db, p.account_id),
    date: p.sent_at ?? p.scheduled_at,
    logo: logo ? `data:${imageType(logo)};base64,${Buffer.from(logo).toString('base64')}` : null,
    brandColor: brand && HEX_COLOR_RE.test(brand) ? brand : null,
  }
}
