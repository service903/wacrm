// ============================================================
// Google review requests (migration 088). Server only.
//
//   parseReviewSettings / loadReviewSettings
//   runReviewRequests        the 5 minute job: send the queued requests
//   runReviewReminders       the same job: one reminder (migration 129)
//   queueReviewRequest       "Ask for a review" on an invoice
//   askForReviews            "Ask for a review" for any contacts
//   dispatchReviewIssueTap   the customer tapped "Share a concern"
// ============================================================

import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { isOptOutTagName } from '@/lib/broadcast-audience'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { ISSUE_BUTTON_TEXT, OLD_ISSUE_BUTTON_TEXT, OLD_REVIEW_SERVICE_TEMPLATE_NAME, REVIEW_SERVICE_TEMPLATE_NAME } from './review-template'

export const REVIEW_TOKEN_RE = /^[A-Za-z0-9_-]{22,40}$/
const COOLDOWN_DAYS = 90
/** A queued request older than this is dropped instead of sent. */
const STALE_MS = 7 * 86_400_000

export interface ReviewSettings {
  enabled: boolean
  review_url: string | null
  delay_hours: number
  template_name: string | null
  template_language: string | null
}

/** A Google review link: https, and a Google address or g.page short link. */
export function cleanReviewUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const v = raw.trim()
  if (!v) return null
  let u: URL
  try {
    u = new URL(v)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || v.length > 500) return null
  const host = u.hostname.toLowerCase()
  const google = host === 'g.page' || host === 'maps.app.goo.gl' || host === 'goo.gl' || host === 'g.co' || /(^|\.)google\.(com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/.test(host)
  return google ? u.toString() : null
}

export function normalizeReviewSettings(row: Record<string, unknown> | null): ReviewSettings {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const delay = Number(row?.delay_hours)
  return {
    enabled: row?.enabled === true,
    review_url: str(row?.review_url),
    delay_hours: Number.isInteger(delay) && delay >= 0 && delay <= 168 ? delay : 3,
    template_name: str(row?.template_name),
    template_language: str(row?.template_language),
  }
}

export function parseReviewSettings(body: Record<string, unknown>): ReviewSettings | { error: string } {
  const url = typeof body.review_url === 'string' && body.review_url.trim() ? cleanReviewUrl(body.review_url) : null
  if (typeof body.review_url === 'string' && body.review_url.trim() && !url) {
    return { error: 'Paste your Google review link. It starts with https://g.page/ or https://www.google.com/' }
  }
  if (body.enabled === true && !url) return { error: 'Add your Google review link before switching review requests on.' }
  const delay = Number(body.delay_hours)
  if (!Number.isInteger(delay) || delay < 0 || delay > 168) return { error: 'The wait must be 0 to 168 hours.' }
  const tpl = typeof body.template_name === 'string' ? body.template_name.trim().slice(0, 512) : ''
  const lang = typeof body.template_language === 'string' ? body.template_language.trim().slice(0, 20) : ''
  return {
    enabled: body.enabled === true,
    review_url: url,
    delay_hours: delay,
    template_name: tpl || null,
    template_language: tpl ? lang || null : null,
  }
}

export async function loadReviewSettings(db: SupabaseClient, accountId: string): Promise<ReviewSettings> {
  const { data } = await db.from('review_settings').select('*').eq('account_id', accountId).maybeSingle()
  return normalizeReviewSettings((data as Record<string, unknown> | null) ?? null)
}

function siteBaseUrl(): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : '')
  return base ? base.replace(/\/+$/, '') : null
}

export function reviewLinkUrl(token: string): string | null {
  const base = siteBaseUrl()
  return base ? `${base}/r/${token}` : null
}

export function newReviewToken(): string {
  return randomBytes(16).toString('hex')
}

/** Review requests go out between 10 am and 8 pm India time. */
export function isReviewHour(now = new Date()): boolean {
  const h = new Date(now.getTime() + 5.5 * 3_600_000).getUTCHours()
  return h >= 10 && h < 20
}

function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there'
}

/** The plain message, used inside the 24 hour window when no template is chosen. */
export function reviewText(name: string | null, business: string, link: string, service: string | null = null): string {
  return [
    `Hi ${firstName(name)}, thank you for choosing ${business || 'us'}${service ? ` for your ${service}` : ''}! 🙏`,
    '',
    'We would love to hear about your experience. Could you leave us a short Google review? It takes less than a minute:',
    link,
    '',
    'If you have any concern or need help, just reply here and we will look into it personally.',
  ].join('\n')
}

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

/** Invoice lines that say nothing about the service. */
const GENERIC_LINE = /^(payment|advance|balance|amount|misc|miscellaneous|others?|charges?|fees?|professional fees?|service charges?)\b/i

/** Shortens a line name to a service: first part, at most 60 characters. */
function cleanService(name: string): string {
  let v = name.split(/\n| - | – | — |\(|\|/)[0].replace(/\s+/g, ' ').trim()
  if (v.length > 60) v = v.slice(0, 60).replace(/\s+\S*$/, '')
  return v.replace(/[.,;:]+$/, '')
}

/**
 * The service a customer paid for, from the invoice lines: "GST
 * registration", or "GST registration and Trademark filing". Null when
 * the lines are only generic ("Payment", "Advance").
 */
export function serviceFromItems(items: unknown): string | null {
  const names = (Array.isArray(items) ? items : [])
    .map((l) => cleanService(String((l as { name?: unknown })?.name ?? '')))
    .filter((n) => n.length >= 3 && !GENERIC_LINE.test(n))
  const unique = [...new Set(names)]
  if (unique.length === 0) return null
  if (unique.length >= 2) {
    const two = `${unique[0]} and ${unique[1]}`
    if (two.length <= 60) return two
  }
  return unique[0]
}

/**
 * The service to name in a review request: from the request's invoice, or
 * else the customer's latest paid invoice of the last year. Stage bills
 * and school fee bills are left out ("your Foundation stage" reads oddly).
 */
async function serviceFor(db: SupabaseClient, row: { account_id: string; contact_id: string; invoice_id?: string | null }): Promise<string | null> {
  try {
    type Inv = { id: string; items: unknown }
    let inv: Inv | null
    if (row.invoice_id) {
      const { data } = await db.from('invoices').select('id, items').eq('id', row.invoice_id).maybeSingle()
      inv = (data as Inv | null) ?? null
    } else {
      const since = new Date(Date.now() - 365 * 86_400_000).toISOString()
      const { data } = await db
        .from('invoices')
        .select('id, items')
        .eq('account_id', row.account_id)
        .eq('contact_id', row.contact_id)
        .eq('status', 'paid')
        .gt('created_at', since)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      inv = (data as Inv | null) ?? null
    }
    if (!inv) return null
    const [stage, fee] = await Promise.all([
      db.from('project_stages').select('id').eq('invoice_id', inv.id).limit(1),
      db.from('fee_invoices').select('id').eq('invoice_id', inv.id).limit(1),
    ])
    if (stage.data?.length || fee.data?.length) return null
    return serviceFromItems(inv.items)
  } catch {
    return null
  }
}

type Tpl = { name: string; body_text: string; language: string | null; buttons: unknown }

/** The template that names the service: the new wording once Meta approves it. */
async function findServiceTemplate(db: SupabaseClient, accountId: string, language: string | null): Promise<Tpl | null> {
  return (
    (await findApprovedTemplate(db, accountId, REVIEW_SERVICE_TEMPLATE_NAME, language)) ??
    (await findApprovedTemplate(db, accountId, OLD_REVIEW_SERVICE_TEMPLATE_NAME, language))
  )
}

async function findApprovedTemplate(db: SupabaseClient, accountId: string, name: string, language: string | null): Promise<Tpl | null> {
  let tq = db
    .from('message_templates')
    .select('name, body_text, language, buttons')
    .eq('account_id', accountId)
    .eq('name', name)
    .eq('status', 'APPROVED')
  if (language) tq = tq.eq('language', language)
  const { data } = await tq.limit(1).maybeSingle()
  return (data as Tpl | null) ?? null
}

/** Fills {{1}}, {{2}}… in a template body. */
export function fillTemplate(body: string, values: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (m, n) => values[Number(n) - 1] ?? m)
}

export interface ReviewPreview {
  /** The customer the preview is for. */
  forName: string
  /** The message as this customer will see it. */
  text: string
  /** Button labels under the message (templates only). */
  buttons: string[]
  /** The WhatsApp template used, or null for a plain message. */
  template: string | null
  /** Why it may not send, e.g. the template is not approved yet. */
  warning: string | null
}

/**
 * The exact message one customer would get, without sending anything:
 * same choice of template and same name, business and service as
 * sendReviewRequest. Never throws.
 */
export async function previewReviewMessage(db: SupabaseClient, accountId: string, contactId: string): Promise<ReviewPreview | { error: string }> {
  try {
    const settings = await loadReviewSettings(db, accountId)
    if (!settings.review_url) return { error: 'Add your Google review link in Settings first.' }
    const { data: c } = await db.from('contacts').select('name, phone').eq('account_id', accountId).eq('id', contactId).maybeSingle()
    if (!c) return { error: 'Contact not found.' }
    const contact = c as { name: string | null; phone: string | null }
    const forName = contact.name || contact.phone || ''
    const name = firstName(contact.name)
    const business = await businessName(db, accountId)
    const service = await serviceFor(db, { account_id: accountId, contact_id: contactId })
    if (settings.template_name) {
      const withService = service ? await findServiceTemplate(db, accountId, settings.template_language) : null
      const tpl = withService ?? (await findApprovedTemplate(db, accountId, settings.template_name, settings.template_language))
      if (!tpl) {
        return { forName, text: '', buttons: [], template: settings.template_name, warning: `The template "${settings.template_name}" is not approved yet, so this will not send.` }
      }
      const values = withService ? [name, business, service!] : [name, business]
      const buttons = (Array.isArray(tpl.buttons) ? (tpl.buttons as { text?: string }[]) : []).map((b) => String(b.text ?? '')).filter(Boolean)
      return { forName, text: fillTemplate(tpl.body_text, values.map((v) => cleanTemplateValue(v))), buttons, template: tpl.name, warning: null }
    }
    return {
      forName,
      text: reviewText(contact.name, business, settings.review_url, service),
      buttons: [],
      template: null,
      warning: 'No template is chosen, so this only reaches customers who messaged you in the last 24 hours.',
    }
  } catch {
    return { error: 'Could not make the preview.' }
  }
}

interface RequestRow {
  id: string
  account_id: string
  contact_id: string
  invoice_id?: string | null
  token: string
  created_at: string
}

/** Sends one request. Null when sent, else why not ("skip:" = not an error). Never throws. */
export async function sendReviewRequest(db: SupabaseClient, row: RequestRow, settings: ReviewSettings): Promise<string | null> {
  try {
    if (!settings.enabled || !settings.review_url) return 'skip:Review requests are switched off.'
    if (isBlocked(await getAccountAccessState(db, row.account_id))) return 'The CRM account is paused.'
    const { data: c } = await db.from('contacts').select('name, phone').eq('id', row.contact_id).maybeSingle()
    const contact = c as { name: string | null; phone: string | null } | null
    if (!contact) return 'skip:The contact was deleted.'
    // Someone who opted out of messages (an "opted-out" tag) is not asked.
    const { data: tags } = await db.from('contact_tags').select('tag:tags(name)').eq('contact_id', row.contact_id)
    const tagNames = ((tags ?? []) as unknown as { tag: { name: string } | { name: string }[] | null }[]).flatMap((t) =>
      Array.isArray(t.tag) ? t.tag.map((x) => x.name) : t.tag ? [t.tag.name] : [],
    )
    if (tagNames.some(isOptOutTagName)) return 'skip:The customer opted out of messages.'
    const e164 = normalizeStorePhone(contact.phone ?? '', '91')
    if (!e164) return 'skip:The customer has no WhatsApp number.'
    const { conversationId } = await resolveConversationByPhone(db, row.account_id, e164, contact.name)
    const business = await businessName(db, row.account_id)
    const link = reviewLinkUrl(row.token) ?? settings.review_url

    const service = await serviceFor(db, row)

    if (settings.template_name) {
      const findTemplate = (name: string, language: string | null) => findApprovedTemplate(db, row.account_id, name, language)
      // When the service is known and the service template is approved,
      // name the service; otherwise the chosen template, as before.
      const withService = service ? await findServiceTemplate(db, row.account_id, settings.template_language) : null
      const template = withService ?? (await findTemplate(settings.template_name, settings.template_language))
      if (!template) return `The template "${settings.template_name}" is not approved yet.`
      let count = 0
      for (const m of template.body_text.matchAll(/\{\{(\d+)\}\}/g)) count = Math.max(count, Number(m[1]))
      const order = withService ? [firstName(contact.name), business, service!] : [firstName(contact.name), business]
      const body = Array.from({ length: count }, (_, i) => cleanTemplateValue(order[i] ?? business))
      const buttons = Array.isArray(template.buttons) ? (template.buttons as { type?: string; url?: string }[]) : []
      const buttonParams: Record<number, string> = {}
      buttons.forEach((b, i) => {
        if (String(b.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(b.url ?? '')) buttonParams[i] = row.token
      })
      await sendMessageToConversation(db, row.account_id, {
        conversationId,
        messageType: 'template',
        templateName: template.name,
        templateLanguage: template.language || settings.template_language || 'en',
        templateParams: body,
        templateMessageParams: { body, ...(Object.keys(buttonParams).length ? { buttonParams } : {}) },
      })
      return null
    }

    await sendMessageToConversation(db, row.account_id, {
      conversationId,
      messageType: 'text',
      contentText: reviewText(contact.name, business, link, service),
    })
    return null
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    if (!settings.template_name && /24|window|re-engage|131047/i.test(message)) {
      return 'The chat has been quiet for more than 24 hours, so WhatsApp needs a template. Choose one in Settings > Invoices > Google reviews.'
    }
    return message
  }
}

/** The 5 minute job. Returns how many requests were sent. */
export async function runReviewRequests(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isReviewHour(now)) return 0
  const { data, error } = await db
    .from('review_requests')
    .select('id, account_id, contact_id, invoice_id, token, created_at')
    .eq('status', 'queued')
    .lte('due_at', now.toISOString())
    .order('due_at')
    .limit(100)
  if (error || !data?.length) return 0 // nothing due, or migration 088 not run
  const cache = new Map<string, ReviewSettings>()
  let sent = 0
  for (const row of data as RequestRow[]) {
    if (!cache.has(row.account_id)) cache.set(row.account_id, await loadReviewSettings(db, row.account_id))
    if ((await processRequest(db, row, cache.get(row.account_id)!, now)) === null) sent++
  }
  return sent
}

/** A reminder goes this long after the request, and not after the second limit. */
const REMIND_AFTER_MS = 3 * 86_400_000
const REMIND_UNTIL_MS = 6 * 86_400_000

export interface ReminderRow {
  sent_at: string | null
  clicked_at: string | null
  issue_at: string | null
  reminded_at: string | null
}

/**
 * One reminder only, and only to someone who has done nothing: not opened
 * the review page, not reported a problem and not written to us since.
 */
export function needsReminder(row: ReminderRow, lastInboundAt: string | null, now: Date): boolean {
  if (!row.sent_at || row.clicked_at || row.issue_at || row.reminded_at) return false
  const sent = Date.parse(row.sent_at)
  const age = now.getTime() - sent
  if (age < REMIND_AFTER_MS || age > REMIND_UNTIL_MS) return false
  return !lastInboundAt || Date.parse(lastInboundAt) <= sent
}

/** Part of the 5 minute job. Returns how many reminders were sent. */
export async function runReviewReminders(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isReviewHour(now)) return 0
  const { data: on, error } = await db.from('review_settings').select('*').eq('remind', true).eq('enabled', true)
  if (error || !on?.length) return 0 // nobody switched it on, or migration 129 not run
  let sent = 0
  for (const s of on as Record<string, unknown>[]) {
    const accountId = String(s.account_id)
    const settings = normalizeReviewSettings(s)
    const { data } = await db
      .from('review_requests')
      .select('id, account_id, contact_id, invoice_id, token, created_at, sent_at, clicked_at, issue_at, reminded_at')
      .eq('account_id', accountId)
      .eq('status', 'sent')
      .is('clicked_at', null)
      .is('issue_at', null)
      .is('reminded_at', null)
      .lte('sent_at', new Date(now.getTime() - REMIND_AFTER_MS).toISOString())
      .gte('sent_at', new Date(now.getTime() - REMIND_UNTIL_MS).toISOString())
      .order('sent_at')
      .limit(50)
    for (const row of (data ?? []) as (RequestRow & ReminderRow)[]) {
      const { data: chat } = await db
        .from('conversations')
        .select('last_inbound_at')
        .eq('account_id', accountId)
        .eq('contact_id', row.contact_id)
        .order('last_inbound_at', { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle()
      if (!needsReminder(row, (chat as { last_inbound_at?: string | null } | null)?.last_inbound_at ?? null, now)) continue
      // Claim first, so it can never go twice. A failed reminder is not retried.
      const { data: claimed } = await db
        .from('review_requests')
        .update({ reminded_at: now.toISOString() })
        .eq('id', row.id)
        .is('reminded_at', null)
        .select('id')
        .maybeSingle()
      if (!claimed) continue
      const reason = await sendReviewRequest(db, row, settings)
      if (reason === null) sent++
      else console.warn('[reviews] reminder not sent:', reason)
    }
  }
  return sent
}

/**
 * Claims one queued request and sends it. Null when sent, else the reason
 * (already taken by another run, too old, skipped or failed). Never throws.
 */
async function processRequest(db: SupabaseClient, row: RequestRow, settings: ReviewSettings, now: Date): Promise<string | null> {
  // Claim first, so two runs never send the same request.
  const { data: claimed } = await db
    .from('review_requests')
    .update({ status: 'sent', sent_at: now.toISOString() })
    .eq('id', row.id)
    .eq('status', 'queued')
    .select('id')
    .maybeSingle()
  if (!claimed) return 'Already being sent.'
  if (now.getTime() - Date.parse(row.created_at) > STALE_MS) {
    await db.from('review_requests').update({ status: 'skipped', sent_at: null, error: 'Too old to send.' }).eq('id', row.id)
    return 'Too old to send.'
  }
  const reason = await sendReviewRequest(db, row, settings)
  if (reason === null) return null
  const skip = reason.startsWith('skip:')
  const text = (skip ? reason.slice(5) : reason).slice(0, 300)
  await db
    .from('review_requests')
    .update({ status: skip ? 'skipped' : 'failed', sent_at: null, error: text })
    .eq('id', row.id)
  return text
}

/**
 * "Ask for a review" by hand (from an invoice). Queued to go out now.
 * Refused when the customer was asked in the last 90 days.
 */
export async function queueReviewRequest(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  invoiceId: string | null,
): Promise<string | null> {
  const r = await queueOne(db, accountId, contactId, invoiceId)
  return typeof r === 'string' ? r : null
}

/** Queues one request due now. The new row, or why not. */
async function queueOne(db: SupabaseClient, accountId: string, contactId: string, invoiceId: string | null): Promise<RequestRow | string> {
  const settings = await loadReviewSettings(db, accountId)
  if (!settings.review_url) return 'Add your Google review link in Settings > Invoices > Google reviews first.'
  const since = new Date(Date.now() - COOLDOWN_DAYS * 86_400_000).toISOString()
  const { data: recent } = await db
    .from('review_requests')
    .select('id')
    .eq('contact_id', contactId)
    .in('status', ['queued', 'sent'])
    .gt('created_at', since)
    .limit(1)
  if (recent?.length) return 'This customer was already asked for a review in the last 90 days.'
  const { data, error } = await db
    .from('review_requests')
    .insert({ account_id: accountId, contact_id: contactId, invoice_id: invoiceId, token: newReviewToken(), due_at: new Date().toISOString() })
    .select('id, account_id, contact_id, invoice_id, token, created_at')
    .single()
  return error || !data ? 'Could not queue the request. Has migration 088 been run?' : (data as RequestRow)
}

/** At most this many contacts in one "Ask for a review". */
export const MAX_ASK = 200
/** Up to this many are sent at once; the rest go with the 5 minute job. */
const SEND_NOW = 10

export interface AskResult {
  sent: number
  queued: number
  skipped: { name: string; reason: string }[]
}

/**
 * "Ask for a Google review" for any contacts, with no invoice needed.
 * During sending hours a few are sent straight away; the rest are queued
 * for the 5 minute job (outside 10 am to 8 pm they wait for 10 am).
 * Each customer is still asked at most once in 90 days. Never throws.
 */
export async function askForReviews(db: SupabaseClient, accountId: string, contactIds: string[], now = new Date()): Promise<AskResult | { error: string }> {
  const settings = await loadReviewSettings(db, accountId)
  if (!settings.review_url) return { error: 'Add your Google review link in Settings > Invoices > Google reviews first.' }
  if (!settings.enabled) return { error: 'Switch on "Ask paid customers for a review" in Settings > Invoices > Google reviews first.' }
  const ids = [...new Set(contactIds)].slice(0, MAX_ASK)
  const { data } = await db.from('contacts').select('id, name, phone').eq('account_id', accountId).in('id', ids)
  const contacts = (data ?? []) as { id: string; name: string | null; phone: string | null }[]
  const out: AskResult = { sent: 0, queued: 0, skipped: [] }
  const sendNow = isReviewHour(now) && contacts.length <= SEND_NOW
  for (const c of contacts) {
    const name = c.name || c.phone || 'Contact'
    if (!c.phone) {
      out.skipped.push({ name, reason: 'No WhatsApp number.' })
      continue
    }
    const row = await queueOne(db, accountId, c.id, null)
    if (typeof row === 'string') {
      out.skipped.push({ name, reason: row })
      continue
    }
    if (!sendNow) {
      out.queued++
      continue
    }
    const reason = await processRequest(db, row, settings, now)
    if (reason === null) out.sent++
    else out.skipped.push({ name, reason })
  }
  return out
}

/** Whether a tapped button (already lower case) is the private feedback one, new or old. */
export function isIssueTap(said: string): boolean {
  const plain = said.replace(/\u2019/g, "'")
  return plain === ISSUE_BUTTON_TEXT.toLowerCase() || plain === OLD_ISSUE_BUTTON_TEXT.toLowerCase()
}

/**
 * The customer tapped "Share a concern" (or the older button) on a review request.
 * Thanks them, asks what went wrong and tells the team. Returns true
 * when it handled the tap. Never throws.
 */
export async function dispatchReviewIssueTap(args: {
  accountId: string
  conversationId: string
  contactId: string
  text: string
  replyId: string | null
}): Promise<boolean> {
  const said = (args.replyId || args.text || '').trim().toLowerCase().replace(/[’']/g, "'")
  if (!isIssueTap(said)) return false
  const db = supabaseAdmin()
  try {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const { data } = await db
      .from('review_requests')
      .select('id, issue_at')
      .eq('account_id', args.accountId)
      .eq('contact_id', args.contactId)
      .eq('status', 'sent')
      .gt('sent_at', since)
      .order('sent_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const req = data as { id: string; issue_at: string | null } | null
    if (!req) return false
    if (!req.issue_at) await db.from('review_requests').update({ issue_at: new Date().toISOString() }).eq('id', req.id)
    await sendMessageToConversation(db, args.accountId, {
      conversationId: args.conversationId,
      messageType: 'text',
      contentText: "Thank you for telling us. Please write your concern here, and we will personally look into it and get back to you.",
    })
    if (!req.issue_at) {
      const { data: c } = await db.from('contacts').select('name, phone').eq('id', args.contactId).maybeSingle()
      const who = (c as { name?: string | null; phone?: string | null } | null)?.name || (c as { phone?: string | null } | null)?.phone || 'A customer'
      const title = `${who} shared a concern`
      const body = 'They chose this on a Google review request. Please reply in the chat.'
      const { data: profiles } = await db.from('profiles').select('user_id').eq('account_id', args.accountId)
      const userIds = ((profiles ?? []) as { user_id: string }[]).map((p) => p.user_id)
      if (userIds.length) {
        await db.from('notifications').insert(
          userIds.map((u) => ({
            account_id: args.accountId,
            user_id: u,
            type: 'review_feedback',
            contact_id: args.contactId,
            conversation_id: args.conversationId,
            title: title.slice(0, 250),
            body,
          })),
        )
      }
      await sendPushToAccount(db, {
        accountId: args.accountId,
        payload: { title, body, url: `/inbox?c=${args.conversationId}`, conversationId: args.conversationId },
      })
    }
    return true
  } catch (err) {
    console.error('[reviews] issue tap failed:', err)
    return false
  }
}
