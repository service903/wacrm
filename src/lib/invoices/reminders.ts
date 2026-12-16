// ============================================================
// Payment collection (migration 085). Server only.
//
//   nextReminderDate      when the next reminder for an invoice is due
//   ageing                the "who owes me" summary on the Invoices page
//   ensurePayToken        the secret in an invoice's pay page link
//   sendInvoiceReminder   one WhatsApp reminder (template, or a plain
//                         message while the chat is open)
//   runPaymentReminders   the 5 minute job
// ============================================================

import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import { createPaymentRequest, loadPaymentSettings } from '@/lib/payments/create-request'
import { ITEM_NAME_MAX, MAX_AMOUNT_PAISE } from '@/lib/payments/whatsapp-pay'

import { formatAmount, indiaDate } from './gst'
import type { Delivery } from '@/lib/documents/deliver'

export const UPI_ID_RE = /^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/
export const DEFAULT_SCHEDULE = [0, 3, 7, 15]
export const DEFAULT_DUE_DAYS = 7
export const MAX_REMINDERS = 6

/** Extra invoice columns from migration 085. */
export const REMINDER_COLUMNS = 'due_date, reminders_paused, reminders_sent, last_reminder_at, reminder_error, paid_claim'

export interface ReminderSettings {
  account_id: string
  enabled: boolean
  due_days: number
  schedule: number[]
  template_name: string | null
  template_language: string | null
  upi_id: string | null
  payee_name: string | null
}

export interface PaidClaim {
  utr: string
  paid_on: string
  note: string
  at: string
}

export interface ReminderInvoice {
  id: string
  account_id: string
  number: string
  invoice_date: string
  due_date: string | null
  status: 'unpaid' | 'paid' | 'cancelled'
  total: number
  customer_name: string
  customer_phone: string | null
  contact_id: string | null
  conversation_id: string | null
  pay_token: string | null
  reminders_paused: boolean
  reminders_sent: number
  last_reminder_at: string | null
}

const REMINDER_INVOICE_COLUMNS =
  'id, account_id, number, invoice_date, due_date, status, total, customer_name, customer_phone, contact_id, conversation_id, pay_token, reminders_paused, reminders_sent, last_reminder_at'

export class ReminderError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

// ------------------------------------------------------------
// Dates (all YYYY-MM-DD, India)
// ------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isDateString(v: unknown): v is string {
  return typeof v === 'string' && DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Whole days from a to b (b later = positive). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

/** 12 Dec 2026 */
export function formatDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return `${d} ${months[m - 1]} ${y}`
}

/** Hour of the day in India (0-23). */
export function indiaHour(now = new Date()): number {
  return new Date(now.getTime() + 5.5 * 3_600_000).getUTCHours()
}

/** Reminders only go out at a polite time: 10 am to 7 pm India time. */
export function isPoliteHour(now = new Date()): boolean {
  const h = indiaHour(now)
  return h >= 10 && h < 19
}

// ------------------------------------------------------------
// Settings
// ------------------------------------------------------------

export function cleanSchedule(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null
  const days = raw.map((v) => Number(v))
  if (days.length < 1 || days.length > MAX_REMINDERS) return null
  if (days.some((n) => !Number.isInteger(n) || n < 0 || n > 120)) return null
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  return sorted
}

export function normalizeReminderSettings(row: Record<string, unknown> | null, accountId: string): ReminderSettings {
  const schedule = cleanSchedule(row?.schedule) ?? DEFAULT_SCHEDULE
  const due = Number(row?.due_days)
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return {
    account_id: accountId,
    enabled: row?.enabled === true,
    due_days: Number.isInteger(due) && due >= 0 && due <= 365 ? due : DEFAULT_DUE_DAYS,
    schedule,
    template_name: str(row?.template_name),
    template_language: str(row?.template_language),
    upi_id: str(row?.upi_id),
    payee_name: str(row?.payee_name),
  }
}

/** Checks a PUT body from Settings. */
export function parseReminderSettings(
  body: Record<string, unknown>,
): { settings: Omit<ReminderSettings, 'account_id'> } | { error: string } {
  const due = Number(body.due_days)
  if (!Number.isInteger(due) || due < 0 || due > 365) return { error: 'Due days must be a whole number from 0 to 365.' }
  const schedule = cleanSchedule(body.schedule)
  if (!schedule) return { error: 'Choose 1 to 6 reminder days, each from 0 to 120.' }
  const upi = typeof body.upi_id === 'string' ? body.upi_id.trim() : ''
  if (upi && !UPI_ID_RE.test(upi)) return { error: 'The UPI ID does not look right. It looks like name@bank.' }
  const payee = typeof body.payee_name === 'string' ? body.payee_name.trim().slice(0, 60) : ''
  const tpl = typeof body.template_name === 'string' ? body.template_name.trim().slice(0, 512) : ''
  const lang = typeof body.template_language === 'string' ? body.template_language.trim().slice(0, 20) : ''
  const enabled = body.enabled === true
  return {
    settings: {
      enabled,
      due_days: due,
      schedule,
      template_name: tpl || null,
      template_language: tpl ? lang || null : null,
      upi_id: upi || null,
      payee_name: payee || null,
    },
  }
}

export async function loadReminderSettings(db: SupabaseClient, accountId: string): Promise<ReminderSettings> {
  const { data } = await db.from('payment_reminder_settings').select('*').eq('account_id', accountId).maybeSingle()
  return normalizeReminderSettings((data as Record<string, unknown> | null) ?? null, accountId)
}

/** The due date for a new unpaid invoice. Never throws (no table yet = 7 days). */
export async function dueDateFor(db: SupabaseClient, accountId: string, invoiceDate: string): Promise<string> {
  try {
    const s = await loadReminderSettings(db, accountId)
    return addDays(invoiceDate, s.due_days)
  } catch {
    return addDays(invoiceDate, DEFAULT_DUE_DAYS)
  }
}

// ------------------------------------------------------------
// When to remind
// ------------------------------------------------------------

/**
 * The day the next reminder is due, or null when every reminder has
 * gone. Reminder n goes `schedule[n]` days after the due date, but never
 * sooner after the last one than the plan's own gap, so an invoice that
 * was already long overdue when reminders were switched on does not get
 * several messages on consecutive days.
 */
export function nextReminderDate(
  inv: { due_date: string | null; invoice_date: string; reminders_sent: number; last_reminder_at: string | null },
  schedule: number[],
): string | null {
  const n = inv.reminders_sent
  if (n >= schedule.length) return null
  const due = inv.due_date ?? addDays(inv.invoice_date, DEFAULT_DUE_DAYS)
  let date = addDays(due, schedule[n])
  if (n > 0 && inv.last_reminder_at) {
    const gap = Math.max(1, schedule[n] - schedule[n - 1])
    const earliest = addDays(indiaDate(new Date(inv.last_reminder_at)), gap)
    if (earliest > date) date = earliest
  }
  return date
}

// ------------------------------------------------------------
// Who owes me: the ageing summary
// ------------------------------------------------------------

export type AgeBucket = 'notDue' | 'd1_30' | 'd31_60' | 'd60plus'
export const AGE_BUCKETS: AgeBucket[] = ['notDue', 'd1_30', 'd31_60', 'd60plus']

export function ageBucket(due: string | null, today: string): AgeBucket {
  if (!due) return 'notDue'
  const late = daysBetween(due, today)
  if (late <= 0) return 'notDue'
  if (late <= 30) return 'd1_30'
  if (late <= 60) return 'd31_60'
  return 'd60plus'
}

export interface Ageing {
  total: number
  count: number
  overdue: number
  overdueCount: number
  buckets: Record<AgeBucket, { amount: number; count: number }>
  topCustomers: { name: string; phone: string | null; amount: number; count: number; oldestDue: string | null }[]
  claims: number
}

export function ageing(
  rows: { status: string; total: number; due_date: string | null; customer_name: string; customer_phone: string | null; paid_claim?: unknown }[],
  today: string,
): Ageing {
  const buckets = Object.fromEntries(AGE_BUCKETS.map((b) => [b, { amount: 0, count: 0 }])) as Ageing['buckets']
  const people = new Map<string, Ageing['topCustomers'][number]>()
  let total = 0
  let count = 0
  let claims = 0
  for (const r of rows) {
    if (r.status !== 'unpaid') continue
    total += r.total
    count++
    if (r.paid_claim) claims++
    const b = ageBucket(r.due_date, today)
    buckets[b].amount += r.total
    buckets[b].count++
    const key = (r.customer_phone || r.customer_name || '-').trim().toLowerCase()
    const p = people.get(key) ?? { name: r.customer_name, phone: r.customer_phone, amount: 0, count: 0, oldestDue: null }
    p.amount += r.total
    p.count++
    if (r.due_date && (!p.oldestDue || r.due_date < p.oldestDue)) p.oldestDue = r.due_date
    people.set(key, p)
  }
  const overdue = total - buckets.notDue.amount
  return {
    total,
    count,
    overdue,
    overdueCount: count - buckets.notDue.count,
    buckets,
    topCustomers: [...people.values()].sort((a, b) => b.amount - a.amount).slice(0, 5),
    claims,
  }
}

// ------------------------------------------------------------
// The pay page link
// ------------------------------------------------------------

export const PAY_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/

export function newPayToken(): string {
  return randomBytes(16).toString('base64url')
}

/** The invoice's pay page secret, made the first time it is needed. */
export async function ensurePayToken(db: SupabaseClient, inv: { id: string; pay_token: string | null }): Promise<string> {
  if (inv.pay_token) return inv.pay_token
  const token = newPayToken()
  const { data } = await db
    .from('invoices')
    .update({ pay_token: token })
    .eq('id', inv.id)
    .is('pay_token', null)
    .select('pay_token')
    .maybeSingle()
  if (data?.pay_token) return data.pay_token as string
  // Someone else made one at the same moment: use theirs.
  const { data: again } = await db.from('invoices').select('pay_token').eq('id', inv.id).maybeSingle()
  if (again?.pay_token) return again.pay_token as string
  throw new ReminderError('Could not make the pay link.', 500)
}

/** The CRM's public address (same rule as email unsubscribe links). */
function siteBaseUrl(): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : '')
  return base ? base.replace(/\/+$/, '') : null
}

export function payPageUrl(token: string): string | null {
  const base = siteBaseUrl()
  return base ? `${base}/pay/${token}` : null
}

/** The link UPI apps open: pay this ID this amount with this note. */
export function upiLink(upiId: string, payee: string, amountPaise: number, note: string): string {
  const params = [
    // Checked against UPI_ID_RE, so safe as is; some apps do not decode "%40".
    `pa=${upiId}`,
    `pn=${encodeURIComponent(payee.slice(0, 50))}`,
    `am=${(amountPaise / 100).toFixed(2)}`,
    'cu=INR',
    `tn=${encodeURIComponent(note.slice(0, 50))}`,
  ]
  return `upi://pay?${params.join('&')}`
}

// ------------------------------------------------------------
// The customer's "I have paid"
// ------------------------------------------------------------

export function parsePaidClaim(body: Record<string, unknown> | null, now = new Date()): { claim: PaidClaim } | { error: string } {
  const utr = typeof body?.utr === 'string' ? body.utr.replace(/\s+/g, '').toUpperCase() : ''
  if (!/^[A-Z0-9]{6,30}$/.test(utr)) return { error: 'Enter the UPI reference (UTR) number from your payment app.' }
  const paidOn = typeof body?.paid_on === 'string' ? body.paid_on : ''
  const today = indiaDate(now)
  if (!isDateString(paidOn) || paidOn > today || daysBetween(paidOn, today) > 365) {
    return { error: 'Enter the date you paid.' }
  }
  const note = typeof body?.note === 'string' ? body.note.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200) : ''
  return { claim: { utr, paid_on: paidOn, note, at: now.toISOString() } }
}

/** CRM alert + phone push to every member of the account. Never throws. */
export async function notifyPaidClaim(
  db: SupabaseClient,
  inv: { id: string; account_id: string; number: string; total: number; customer_name: string; contact_id: string | null },
  claim: PaidClaim,
): Promise<void> {
  try {
    const { data } = await db.from('profiles').select('user_id').eq('account_id', inv.account_id)
    const userIds = ((data ?? []) as { user_id: string }[]).map((p) => p.user_id)
    const title = `Payment claimed: ${inv.customer_name || 'Customer'} paid ₹${formatAmount(inv.total)}`
    const body = `Invoice ${inv.number} · UPI reference ${claim.utr}. Check your bank, then mark it paid.`
    if (userIds.length) {
      await db.from('notifications').insert(
        userIds.map((u) => ({
          account_id: inv.account_id,
          user_id: u,
          type: 'payment_claimed',
          invoice_id: inv.id,
          contact_id: inv.contact_id,
          title: title.slice(0, 250),
          body,
        })),
      )
    }
    await sendPushToAccount(db, {
      accountId: inv.account_id,
      payload: { title, body, url: `/invoices?invoice=${inv.id}`, conversationId: '' },
    })
  } catch (err) {
    console.error('[reminders] paid claim alert failed:', err)
  }
}

// ------------------------------------------------------------
// Sending one reminder
// ------------------------------------------------------------

/** Highest {{n}} in a template text (0 when none). */
export function variableCount(text: string | null | undefined): number {
  let max = 0
  for (const m of (text ?? '').matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

/**
 * Template values in a fixed order: 1 customer name, 2 invoice number,
 * 3 amount (no ₹ sign, the template has it), 4 due date, 5 business
 * name. Extra positions get the business name.
 */
export function reminderValues(
  count: number,
  v: { name: string; number: string; amount: string; due: string; business: string },
): string[] {
  const order = [v.name || 'there', v.number, v.amount, v.due, v.business]
  return Array.from({ length: count }, (_, i) => cleanTemplateValue(order[i] ?? v.business))
}

/** The plain message used when no template is chosen and the chat is open. */
export function reminderText(v: { name: string; number: string; amount: string; due: string; business: string; link: string | null }): string {
  const lines = [
    `Hi ${v.name || 'there'}, a gentle reminder that invoice ${v.number} for ₹${v.amount} was due on ${v.due}.`,
  ]
  if (v.link) lines.push(`You can see the invoice and pay by UPI here: ${v.link}`)
  lines.push(`Thank you, ${v.business}`)
  return lines.join('\n\n')
}

export const PAY_BUTTON_TEXT = 'View and pay'

/**
 * Sends an unpaid invoice as a WhatsApp "Review and pay" request when the
 * account has WhatsApp payments set up (Settings > Payments), and links
 * the request to the invoice (migration 091) so paying it marks the
 * invoice paid. False when payments aren't set up or the amount is over
 * the UPI limit; throws when WhatsApp refuses the message.
 */
export async function sendInvoicePayRequest(
  db: SupabaseClient,
  inv: { id: string; account_id: string; number: string; total: number },
  conversationId: string,
  body: string,
  senderId: string | null,
): Promise<boolean> {
  const settings = await loadPaymentSettings(db, inv.account_id)
  if (!settings || !Number.isSafeInteger(inv.total) || inv.total <= 0 || inv.total > MAX_AMOUNT_PAISE) return false
  const row = await createPaymentRequest(db, inv.account_id, {
    conversationId,
    items: [{ name: `Invoice ${inv.number}`.slice(0, ITEM_NAME_MAX), amount: inv.total, quantity: 1 }],
    note: body,
    senderId,
    settings,
  })
  if (row?.id) {
    const { error } = await db.from('payments').update({ invoice_id: inv.id }).eq('id', row.id as string)
    if (error) console.warn('[invoices] linking the payment request failed (run migration 091):', error.message)
  }
  return true
}

/** True when WhatsApp refused because the 24 hour window is closed. */
export function isWindowError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err)
  return /24|window|re-engage|131047/i.test(message)
}

/** A message whose "View and pay" button opens the invoice's pay page. */
export async function sendPayButton(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  body: string,
  url: string,
  senderId: string | null,
) {
  return sendMessageToConversation(db, accountId, {
    conversationId,
    messageType: 'interactive',
    interactivePayload: { kind: 'link_button', body: body.slice(0, 1024), button_text: PAY_BUTTON_TEXT, url },
    senderId,
  })
}

export async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const fromInvoice = (s as { trade_name?: string | null; legal_name?: string | null } | null)
  if (fromInvoice?.trade_name || fromInvoice?.legal_name) return (fromInvoice.trade_name || fromInvoice.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

export interface TemplateRow {
  body_text: string
  header_type?: string | null
  header_content?: string | null
  language?: string | null
  buttons?: { type?: string; url?: string }[] | null
}

/**
 * Sends one reminder. With a template chosen it always uses it; without
 * one, `allowText` lets a staff member's "Remind now" send a plain
 * message, which WhatsApp only allows within 24 hours of the customer's
 * last message. Returns null when sent, else why not. Never throws.
 */
export async function sendInvoiceReminder(
  db: SupabaseClient,
  inv: ReminderInvoice,
  settings: ReminderSettings,
  opts: { allowText?: boolean; senderId?: string | null } = {},
): Promise<string | null> {
  try {
    if (inv.status !== 'unpaid') return 'This invoice is not unpaid.'
    if (isBlocked(await getAccountAccessState(db, inv.account_id))) return 'The CRM account is paused.'

    let phone = inv.customer_phone
    let name = inv.customer_name
    if (inv.contact_id) {
      const { data } = await db.from('contacts').select('name, phone').eq('id', inv.contact_id).maybeSingle()
      const c = data as { name?: string | null; phone?: string | null } | null
      phone = phone || c?.phone || ''
      name = name || c?.name || ''
    }

    let conversationId = inv.conversation_id
    if (!conversationId) {
      const e164 = normalizeStorePhone(phone ?? '', '91')
      if (!e164) return 'The customer has no WhatsApp number on this invoice.'
      const resolved = await resolveConversationByPhone(db, inv.account_id, e164, name || null)
      conversationId = resolved.conversationId
      await db
        .from('invoices')
        .update({ conversation_id: resolved.conversationId, contact_id: inv.contact_id ?? resolved.contactId })
        .eq('id', inv.id)
    }

    const token = await ensurePayToken(db, inv)
    const link = payPageUrl(token)
    const business = await businessName(db, inv.account_id)
    const values = {
      name: (name || '').split(' ')[0] || name,
      number: inv.number,
      amount: formatAmount(inv.total),
      due: formatDay(inv.due_date ?? inv.invoice_date),
      business,
    }

    if (settings.template_name) {
      let tq = db
        .from('message_templates')
        .select('body_text, header_type, header_content, language, buttons')
        .eq('account_id', inv.account_id)
        .eq('name', settings.template_name)
        .eq('status', 'APPROVED')
      if (settings.template_language) tq = tq.eq('language', settings.template_language)
      const { data: tpl } = await tq.limit(1).maybeSingle()
      if (!tpl) return `The template "${settings.template_name}" is not approved yet.`
      const template = tpl as TemplateRow

      const params: { body: string[]; headerText?: string; buttonParams?: Record<number, string> } = {
        body: reminderValues(variableCount(template.body_text), values),
      }
      if (template.header_type === 'text' && variableCount(template.header_content) > 0) {
        params.headerText = cleanTemplateValue(business)
      }
      // A "Pay now" URL button ending in {{1}} gets the pay page token.
      const buttons = Array.isArray(template.buttons) ? template.buttons : []
      buttons.forEach((b, i) => {
        if (b?.type === 'URL' && typeof b.url === 'string' && /\{\{1\}\}/.test(b.url)) {
          params.buttonParams = { ...(params.buttonParams ?? {}), [i]: token }
        }
      })
      await sendMessageToConversation(db, inv.account_id, {
        conversationId,
        messageType: 'template',
        templateName: settings.template_name,
        templateLanguage: settings.template_language || template.language || 'en',
        templateParams: params.body,
        templateMessageParams: params,
        senderId: opts.senderId ?? null,
      })
      return null
    }

    if (!opts.allowText) return 'No WhatsApp template is chosen in Settings > Invoices > Payment reminders.'
    // Open chat: the pay page sits behind a "View and pay" button
    // instead of a long link. A plain message with the link is the
    // fallback if WhatsApp refuses the button.
    const plain = reminderText({ ...values, link: null })
    try {
      if (await sendInvoicePayRequest(db, inv, conversationId, plain, opts.senderId ?? null)) return null
    } catch (err) {
      if (isWindowError(err)) throw err
    }
    if (link) {
      try {
        await sendPayButton(db, inv.account_id, conversationId, plain, link, opts.senderId ?? null)
        return null
      } catch (err) {
        if (isWindowError(err)) throw err
      }
    }
    await sendMessageToConversation(db, inv.account_id, {
      conversationId,
      messageType: 'text',
      contentText: reminderText({ ...values, link }),
      senderId: opts.senderId ?? null,
    })
    return null
  } catch (err) {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    if (!settings.template_name && /24|window|re-engage|131047/i.test(message)) {
      return 'The chat has been quiet for more than 24 hours, so WhatsApp needs a template. Choose one in Settings > Invoices > Payment reminders.'
    }
    return message
  }
}

/**
 * Sends one reminder on both channels: WhatsApp (as sendInvoiceReminder)
 * when a number is connected, and by email when the customer has an
 * email address (migration 109). `reason` is null when at least one
 * channel reached the customer. Never throws.
 */
export async function remindInvoice(
  db: SupabaseClient,
  inv: ReminderInvoice,
  settings: ReminderSettings,
  opts: { allowText?: boolean; senderId?: string | null } = {},
): Promise<{ reason: string | null; delivery: Delivery }> {
  const { delivered, emailDocument, failed, hasWhatsApp, SENT, skipped } = await import('@/lib/documents/deliver')
  if (inv.status !== 'unpaid') {
    const r = failed('This invoice is not unpaid.')
    return { reason: r.detail, delivery: { whatsapp: r, email: { ...r, to: null } } }
  }
  let whatsapp: Delivery['whatsapp'] = skipped('not_connected')
  if (await hasWhatsApp(db, inv.account_id)) {
    const why = await sendInvoiceReminder(db, inv, settings, opts)
    whatsapp = why ? failed(why) : SENT
  }
  const email = await emailDocument(db, inv.account_id, { kind: 'reminder', id: inv.id, userId: opts.senderId ?? null })
  const delivery = { whatsapp, email }
  if (delivered(delivery)) return { reason: null, delivery }
  const reason =
    whatsapp.status === 'failed'
      ? whatsapp.detail
      : email.status === 'failed'
        ? email.detail
        : email.detail === 'no_email'
          ? 'WhatsApp is not connected and the customer has no email address.'
          : 'WhatsApp is not connected and email reminders are off (Settings > Invoices).'
  return { reason, delivery }
}

/** Records a reminder attempt on the invoice (counted only when sent). */
export async function recordReminder(
  db: SupabaseClient,
  inv: Pick<ReminderInvoice, 'id' | 'reminders_sent'>,
  reason: string | null,
  now = new Date(),
): Promise<void> {
  const patch: Record<string, unknown> = { reminder_error: reason, updated_at: now.toISOString() }
  if (reason === null) {
    patch.reminders_sent = inv.reminders_sent + 1
    patch.last_reminder_at = now.toISOString()
  }
  await db.from('invoices').update(patch).eq('id', inv.id)
}

export async function loadReminderInvoice(db: SupabaseClient, accountId: string, id: string): Promise<ReminderInvoice | null> {
  const { data } = await db
    .from('invoices')
    .select(REMINDER_INVOICE_COLUMNS)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  return (data as ReminderInvoice | null) ?? null
}

// ------------------------------------------------------------
// The 5 minute job
// ------------------------------------------------------------

/**
 * Sends the reminders that are due, between 10 am and 7 pm India time.
 * Each invoice is claimed first (its count moves on only if nobody else
 * moved it), so two runs never send the same reminder twice. A failed
 * send gives the count back and is tried again the next day, so a missing template does not
 * burn the whole plan. Returns how many were sent.
 */
export async function runPaymentReminders(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isPoliteHour(now)) return 0
  const { data: accounts, error: settingsError } = await db
    .from('payment_reminder_settings')
    .select('*')
    .eq('enabled', true)
  if (settingsError) return 0 // migration 085 not run yet
  const settingsByAccount = new Map<string, ReminderSettings>()
  for (const row of (accounts ?? []) as Record<string, unknown>[]) {
    settingsByAccount.set(row.account_id as string, normalizeReminderSettings(row, row.account_id as string))
  }
  if (settingsByAccount.size === 0) return 0

  const today = indiaDate(now)
  const { data, error } = await db
    .from('invoices')
    .select(`${REMINDER_INVOICE_COLUMNS}, reminder_error, updated_at`)
    .in('account_id', [...settingsByAccount.keys()])
    .eq('status', 'unpaid')
    .eq('reminders_paused', false)
    .lte('due_date', today)
    .lt('reminders_sent', MAX_REMINDERS)
    .order('due_date', { ascending: true })
    .limit(200)
  if (error) {
    console.error('[reminders] loading unpaid invoices failed:', error.message)
    return 0
  }

  let sent = 0
  for (const inv of (data ?? []) as Array<ReminderInvoice & { reminder_error: string | null; updated_at: string | null }>) {
    const settings = settingsByAccount.get(inv.account_id)
    if (!settings) continue
    const next = nextReminderDate(inv, settings.schedule)
    if (!next || next > today) continue
    // Tried today already and it failed: wait for tomorrow.
    if (inv.reminder_error && inv.updated_at && indiaDate(new Date(inv.updated_at)) === today) continue

    // Claim: only one run moves the count on.
    const { data: claimed } = await db
      .from('invoices')
      .update({ reminders_sent: inv.reminders_sent + 1, last_reminder_at: now.toISOString() })
      .eq('id', inv.id)
      .eq('reminders_sent', inv.reminders_sent)
      .eq('status', 'unpaid')
      .select('id')
      .maybeSingle()
    if (!claimed) continue

    const { reason } = await remindInvoice(db, inv, settings)
    if (reason === null) {
      await db.from('invoices').update({ reminder_error: null }).eq('id', inv.id)
      sent++
    } else {
      // Give the count back; updated_at keeps it to one try a day.
      await db
        .from('invoices')
        .update({
          reminders_sent: inv.reminders_sent,
          last_reminder_at: inv.last_reminder_at,
          reminder_error: reason,
          updated_at: now.toISOString(),
        })
        .eq('id', inv.id)
    }
  }
  return sent
}
