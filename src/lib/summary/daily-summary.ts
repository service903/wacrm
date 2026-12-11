// ============================================================
// Daily owner summary (migration 090). Server only.
//
//   collectSummary      yesterday's figures and what needs attention
//   summaryValues       the 12 template values, in order
//   summaryText         the same as a plain message
//   sendSummary         WhatsApp it to the chosen numbers
//   runDailySummaries   the 5 minute job: once per India date
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { formatAmount } from '@/lib/invoices/gst'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

const IST_MS = 330 * 60_000
const DAY_MS = 86_400_000
export const MAX_PHONES = 5

export interface SummarySettings {
  enabled: boolean
  phones: string[]
  send_hour: number
  template_name: string | null
  template_language: string | null
  last_sent_on: string | null
  last_error: string | null
}

export interface Summary {
  business: string
  /** "Thu 10 Dec" - the day the "yesterday" figures are for. */
  dayLabel: string
  leads: number
  newDeals: number
  won: { count: number; value: number } // value in rupees
  paid: { count: number; total: number } // paise
  toCollect: { count: number; total: number } // paise
  waitingChats: number
  awaitingSignature: number
  docsPending: number
  reviewIssues: number
  tasksDue: number
  appointments: number
}

// ------------------------------------------------------------
// Dates (India time)
// ------------------------------------------------------------

/** YYYY-MM-DD of the India date at `now`. */
export function istDate(now: Date): string {
  return new Date(now.getTime() + IST_MS).toISOString().slice(0, 10)
}

export function istHour(now: Date): number {
  return new Date(now.getTime() + IST_MS).getUTCHours()
}

/** UTC bounds of yesterday and today, India time. */
export function istRanges(now: Date) {
  const todayStart = new Date(Date.parse(`${istDate(now)}T00:00:00Z`) - IST_MS)
  const yStart = new Date(todayStart.getTime() - DAY_MS)
  const todayEnd = new Date(todayStart.getTime() + DAY_MS)
  return {
    yesterday: { from: yStart.toISOString(), to: todayStart.toISOString() },
    today: { from: todayStart.toISOString(), to: todayEnd.toISOString() },
    dayLabel: new Date(yStart.getTime() + IST_MS).toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).replace(',', ''),
  }
}

// ------------------------------------------------------------
// Settings
// ------------------------------------------------------------

/** Cleans the typed numbers. Returns the list, or the first bad entry. */
export function cleanPhones(raw: unknown): { phones: string[] } | { bad: string } {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\n]/) : []
  const out: string[] = []
  for (const item of list) {
    if (typeof item !== 'string' || !item.trim()) continue
    const e164 = normalizeStorePhone(item, '91')
    if (!e164 || !/^\+\d{8,15}$/.test(e164)) return { bad: item.trim() }
    if (!out.includes(e164)) out.push(e164)
  }
  return { phones: out.slice(0, MAX_PHONES) }
}

export function normalizeSummarySettings(row: Record<string, unknown> | null): SummarySettings {
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const hour = Number(row?.send_hour)
  return {
    enabled: row?.enabled === true,
    phones: Array.isArray(row?.phones) ? (row.phones as unknown[]).filter((p): p is string => typeof p === 'string') : [],
    send_hour: Number.isInteger(hour) && hour >= 5 && hour <= 21 ? hour : 9,
    template_name: str(row?.template_name),
    template_language: str(row?.template_language),
    last_sent_on: str(row?.last_sent_on),
    last_error: str(row?.last_error),
  }
}

export function parseSummarySettings(
  body: Record<string, unknown>,
): Omit<SummarySettings, 'last_sent_on' | 'last_error'> | { error: string } {
  const cleaned = cleanPhones(body.phones)
  if ('bad' in cleaned) return { error: `"${cleaned.bad}" is not a phone number. Use the full number, for example +91 98765 43210.` }
  if (body.enabled === true && cleaned.phones.length === 0) return { error: 'Add at least one number to send the summary to.' }
  const hour = Number(body.send_hour)
  if (!Number.isInteger(hour) || hour < 5 || hour > 21) return { error: 'Choose a time between 5 am and 9 pm.' }
  const tpl = typeof body.template_name === 'string' ? body.template_name.trim().slice(0, 512) : ''
  const lang = typeof body.template_language === 'string' ? body.template_language.trim().slice(0, 20) : ''
  return {
    enabled: body.enabled === true,
    phones: cleaned.phones,
    send_hour: hour,
    template_name: tpl || null,
    template_language: tpl ? lang || null : null,
  }
}

export async function loadSummarySettings(db: SupabaseClient, accountId: string): Promise<SummarySettings> {
  const { data } = await db.from('daily_summary_settings').select('*').eq('account_id', accountId).maybeSingle()
  return normalizeSummarySettings((data as Record<string, unknown> | null) ?? null)
}

// ------------------------------------------------------------
// Figures
// ------------------------------------------------------------

/** A count, or 0 when the table is missing (a migration not run yet). */
async function count(q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number> {
  const { count: n, error } = await q
  return error ? 0 : (n ?? 0)
}

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

export async function collectSummary(db: SupabaseClient, accountId: string, now = new Date()): Promise<Summary> {
  const { yesterday: y, today, dayLabel } = istRanges(now)
  const head = { count: 'exact' as const, head: true }
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString()

  const [business, leads, newDeals, wonRows, paidRows, unpaidRows, chatRows, awaitingSignature, docsPending, reviewIssues, tasksDue, appointments] =
    await Promise.all([
      businessName(db, accountId),
      count(db.from('contacts').select('id', head).eq('account_id', accountId).gte('created_at', y.from).lt('created_at', y.to)),
      count(db.from('deals').select('id', head).eq('account_id', accountId).gte('created_at', y.from).lt('created_at', y.to)),
      db.from('deals').select('value').eq('account_id', accountId).eq('status', 'won').gte('closed_at', y.from).lt('closed_at', y.to).limit(5000),
      db.from('invoices').select('total').eq('account_id', accountId).eq('status', 'paid').gte('paid_at', y.from).lt('paid_at', y.to).limit(5000),
      db.from('invoices').select('total').eq('account_id', accountId).eq('status', 'unpaid').limit(5000),
      db
        .from('conversations')
        .select('last_inbound_at, last_reply_at')
        .eq('account_id', accountId)
        .neq('status', 'closed')
        .not('last_inbound_at', 'is', null)
        .gte('last_inbound_at', new Date(now.getTime() - 30 * DAY_MS).toISOString())
        .limit(5000),
      count(db.from('signature_requests').select('id', head).eq('account_id', accountId).eq('status', 'pending')),
      count(db.from('deal_checklist_items').select('id', head).eq('account_id', accountId).eq('required', true).neq('status', 'received')),
      count(db.from('review_requests').select('id', head).eq('account_id', accountId).gte('issue_at', weekAgo)),
      count(db.from('tasks').select('id', head).eq('account_id', accountId).eq('status', 'open').lt('due_at', today.to)),
      count(
        db.from('appointments').select('id', head).eq('account_id', accountId).eq('status', 'booked').gte('starts_at', today.from).lt('starts_at', today.to),
      ),
    ])

  const won = ((wonRows.data ?? []) as { value: number | string | null }[]).map((r) => Number(r.value) || 0)
  const paid = ((paidRows.data ?? []) as { total: number }[]).map((r) => Number(r.total) || 0)
  const unpaid = ((unpaidRows.data ?? []) as { total: number }[]).map((r) => Number(r.total) || 0)
  const chats = (chatRows.data ?? []) as { last_inbound_at: string; last_reply_at: string | null }[]
  const sum = (a: number[]) => a.reduce((s, n) => s + n, 0)

  return {
    business,
    dayLabel,
    leads,
    newDeals,
    won: { count: won.length, value: sum(won) },
    paid: { count: paid.length, total: sum(paid) },
    toCollect: { count: unpaid.length, total: sum(unpaid) },
    waitingChats: chats.filter((c) => !c.last_reply_at || Date.parse(c.last_reply_at) < Date.parse(c.last_inbound_at)).length,
    awaitingSignature,
    docsPending,
    reviewIssues,
    tasksDue,
    appointments,
  }
}

// ------------------------------------------------------------
// Wording
// ------------------------------------------------------------

/** ₹ in Indian grouping without paise: 1,20,000 */
function rupees(paise: number): string {
  return `₹${formatAmount(Math.round(paise / 100) * 100).replace(/\.00$/, '')}`
}

function withAmount(n: number, paise: number, noun?: [string, string]): string {
  const label = noun ? `${n} ${n === 1 ? noun[0] : noun[1]}` : String(n)
  return n ? `${label} (${rupees(paise)})` : label
}

/** The 12 template values, in the template's order. */
export function summaryValues(s: Summary): string[] {
  return [
    s.business ? `${s.business}, ${s.dayLabel}` : s.dayLabel,
    String(s.leads),
    String(s.newDeals),
    withAmount(s.won.count, Math.round(s.won.value * 100)),
    withAmount(s.paid.count, s.paid.total),
    withAmount(s.toCollect.count, s.toCollect.total, ['invoice', 'invoices']),
    String(s.waitingChats),
    String(s.awaitingSignature),
    String(s.docsPending),
    String(s.reviewIssues),
    String(s.tasksDue),
    String(s.appointments),
  ].map((v) => cleanTemplateValue(v))
}

/** The plain message: same figures, used when no template is chosen. */
export function summaryText(s: Summary, crmUrl: string | null): string {
  const v = summaryValues(s)
  return [
    `☀️ *Good morning! Your summary for ${v[0]}*`,
    '',
    '*Yesterday*',
    `New leads: ${v[1]}`,
    `New deals: ${v[2]}`,
    `Deals won: ${v[3]}`,
    `Payments received: ${v[4]}`,
    '',
    '*Needs attention*',
    `Still to collect: ${v[5]}`,
    `Chats waiting for a reply: ${v[6]}`,
    `Waiting for signature: ${v[7]}`,
    `Documents pending: ${v[8]}`,
    `Customer problems this week: ${v[9]}`,
    '',
    '*Today*',
    `Tasks due or overdue: ${v[10]}`,
    `Appointments: ${v[11]}`,
    ...(crmUrl ? ['', crmUrl] : []),
  ].join('\n')
}

// ------------------------------------------------------------
// Sending
// ------------------------------------------------------------

export function crmDashboardUrl(): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : '')
  return base ? `${base.replace(/\/+$/, '')}/dashboard` : null
}

/** Sends to every number. Returns null when all went, else the first problem. Never throws. */
export async function sendSummary(
  db: SupabaseClient,
  accountId: string,
  settings: Pick<SummarySettings, 'phones' | 'template_name' | 'template_language'>,
  now = new Date(),
): Promise<string | null> {
  if (settings.phones.length === 0) return 'No numbers to send to.'
  let summary: Summary
  try {
    summary = await collectSummary(db, accountId, now)
  } catch (err) {
    return `Could not collect the figures: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300)
  }
  let template: { language: string | null } | null = null
  if (settings.template_name) {
    let tq = db
      .from('message_templates')
      .select('language')
      .eq('account_id', accountId)
      .eq('name', settings.template_name)
      .eq('status', 'APPROVED')
    if (settings.template_language) tq = tq.eq('language', settings.template_language)
    const { data } = await tq.limit(1).maybeSingle()
    if (!data) return `The template "${settings.template_name}" is not approved yet.`
    template = data as { language: string | null }
  }
  const values = summaryValues(summary)
  let problem: string | null = null
  for (const phone of settings.phones) {
    try {
      const { conversationId } = await resolveConversationByPhone(db, accountId, phone, null)
      if (template && settings.template_name) {
        await sendMessageToConversation(db, accountId, {
          conversationId,
          messageType: 'template',
          templateName: settings.template_name,
          templateLanguage: settings.template_language || template.language || 'en',
          templateParams: values,
          templateMessageParams: { body: values },
        })
      } else {
        await sendMessageToConversation(db, accountId, {
          conversationId,
          messageType: 'text',
          contentText: summaryText(summary, crmDashboardUrl()),
        })
      }
    } catch (err) {
      let message = err instanceof Error ? err.message : String(err)
      if (/24|window|re-engage|131047/i.test(message)) {
        message = 'WhatsApp needs a template for this number. Create the suggested template and choose it once approved.'
      }
      problem ??= `${phone}: ${message}`.slice(0, 300)
    }
  }
  return problem
}

/** The 5 minute job: each enabled account once per India date, at or after its hour. */
export async function runDailySummaries(db: SupabaseClient, now = new Date()): Promise<number> {
  const today = istDate(now)
  const hour = istHour(now)
  const { data } = await db
    .from('daily_summary_settings')
    .select('*, account_id')
    .eq('enabled', true)
    .or(`last_sent_on.is.null,last_sent_on.lt.${today}`)
    .lte('send_hour', hour)
    .limit(50)
  let sent = 0
  for (const row of (data ?? []) as (Record<string, unknown> & { account_id: string })[]) {
    const settings = normalizeSummarySettings(row)
    // Claim the day first, so two runs never send twice.
    const { data: claimed } = await db
      .from('daily_summary_settings')
      .update({ last_sent_on: today })
      .eq('account_id', row.account_id)
      .or(`last_sent_on.is.null,last_sent_on.lt.${today}`)
      .select('account_id')
    if (!claimed?.length) continue
    // Too late in the day: skip today rather than send a stale morning summary.
    if (hour >= 22) continue
    if (isBlocked(await getAccountAccessState(db, row.account_id))) continue
    const problem = await sendSummary(db, row.account_id, settings, now)
    await db
      .from('daily_summary_settings')
      .update({ last_error: problem, updated_at: new Date().toISOString() })
      .eq('account_id', row.account_id)
    if (!problem) sent++
  }
  return sent
}
