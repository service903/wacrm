// ============================================================
// Quotation follow-up reminders (migration 114).
//
// For the team only: nothing here ever writes to the customer.
//   follow_up  N days after the quotation was last sent, still open.
//   expiring   the day before its last valid day.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { formatAmount, indiaDate } from '@/lib/invoices/gst'
import { isPoliteHour } from '@/lib/invoices/reminders'
import { sendPushToAccount } from '@/lib/notifications/web-push'

export const DEFAULT_FOLLOWUP_DAYS = 3
export const MAX_FOLLOWUP_DAYS = 60
const BATCH = 200

/** The number typed in Settings, or null when it is not usable. 0 is off. */
export function parseFollowupDays(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isInteger(n) && n >= 0 && n <= MAX_FOLLOWUP_DAYS ? n : null
}

function plusDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export type FollowupKind = 'follow_up' | 'expiring'

/** Which reminder a quotation needs today (dates in India), or null. */
export function followupDue(
  q: { valid_until: string; sentAt: (string | null | undefined)[] },
  days: number,
  today: string,
): FollowupKind | null {
  if (days <= 0) return null
  const last = q.sentAt
    .filter((s): s is string => Boolean(s))
    .map((s) => new Date(s).getTime())
    .sort((a, b) => b - a)[0]
  // Never sent (or edited since): the customer has nothing to accept yet.
  if (!last) return null
  const sentOn = indiaDate(new Date(last))
  if (sentOn < today && q.valid_until === plusDays(today, 1)) return 'expiring'
  return plusDays(sentOn, days) === today ? 'follow_up' : null
}

export function followupText(
  kind: FollowupKind,
  q: { number: string; customer_name: string; total: number },
  days: number,
): { title: string; body: string } {
  const who = q.customer_name || 'the customer'
  const what = `Quotation ${q.number} for ₹${formatAmount(q.total)}`
  return kind === 'expiring'
    ? { title: `Quotation expires tomorrow: ${who}`, body: `${what} is not accepted yet. Tomorrow is its last valid day.` }
    : {
        title: `Follow up with ${who}`,
        body: `${what} was sent ${days === 1 ? 'yesterday' : `${days} days ago`} and is not accepted yet.`,
      }
}

interface Row {
  id: string
  account_id: string
  number: string
  customer_name: string
  total: number
  valid_until: string
  sent_at: string | null
  emailed_at: string | null
  contact_id: string | null
  created_by: string | null
}

/**
 * Looks at each open quotation once a day, between 10 am and 7 pm India
 * time. The day is written first, so two runs never remind twice.
 * Returns how many reminders were given.
 */
export async function runQuotationFollowups(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isPoliteHour(now)) return 0
  const today = indiaDate(now)
  const { data, error } = await db
    .from('quotations')
    .select('id, account_id, number, customer_name, total, valid_until, sent_at, emailed_at, contact_id, created_by')
    .eq('status', 'open')
    .gte('valid_until', today)
    .or(`followup_checked_on.is.null,followup_checked_on.lt.${today}`)
    .order('valid_until', { ascending: true })
    .limit(BATCH)
  if (error) return 0 // migration 114 not run yet
  const rows = (data ?? []) as Row[]
  if (rows.length === 0) return 0

  const ids = rows.map((r) => r.id)
  const accountIds = [...new Set(rows.map((r) => r.account_id))]
  const [{ data: settings, error: settingsError }, { data: signs, error: signsError }] = await Promise.all([
    db.from('invoice_settings').select('account_id, quote_followup_days').in('account_id', accountIds),
    // Sent only for e-signature: that counts as sent too.
    db.from('signature_requests').select('quotation_id, sent_at').in('quotation_id', ids).eq('status', 'pending'),
  ])
  // Nothing is claimed yet, so the next run tries again.
  if (settingsError || signsError) return 0
  const daysFor = new Map(
    ((settings ?? []) as { account_id: string; quote_followup_days: number }[]).map((s) => [s.account_id, s.quote_followup_days]),
  )
  const signSent = new Map<string, (string | null)[]>()
  for (const s of (signs ?? []) as { quotation_id: string; sent_at: string | null }[]) {
    signSent.set(s.quotation_id, [...(signSent.get(s.quotation_id) ?? []), s.sent_at])
  }

  const { data: claimed } = await db
    .from('quotations')
    .update({ followup_checked_on: today })
    .in('id', ids)
    .eq('status', 'open')
    .or(`followup_checked_on.is.null,followup_checked_on.lt.${today}`)
    .select('id')
  const mine = new Set(((claimed ?? []) as { id: string }[]).map((c) => c.id))

  let given = 0
  const blocked = new Map<string, boolean>()
  for (const q of rows) {
    if (!mine.has(q.id)) continue
    const days = daysFor.get(q.account_id) ?? DEFAULT_FOLLOWUP_DAYS
    const kind = followupDue({ valid_until: q.valid_until, sentAt: [q.sent_at, q.emailed_at, ...(signSent.get(q.id) ?? [])] }, days, today)
    if (!kind) continue
    try {
      if (!blocked.has(q.account_id)) blocked.set(q.account_id, isBlocked(await getAccountAccessState(db, q.account_id)))
      if (blocked.get(q.account_id)) continue
      await notifyTeam(db, q, followupText(kind, q, days))
      given++
    } catch (err) {
      console.error('[quotations] follow-up reminder failed:', err)
    }
  }
  return given
}

/** The person who made the quotation, or the whole team if they have left. */
async function notifyTeam(db: SupabaseClient, q: Row, text: { title: string; body: string }): Promise<void> {
  const { data } = await db.from('profiles').select('user_id').eq('account_id', q.account_id)
  const members = ((data ?? []) as { user_id: string }[]).map((p) => p.user_id)
  const maker = q.created_by && members.includes(q.created_by) ? q.created_by : null
  const userIds = maker ? [maker] : members
  if (userIds.length === 0) return
  const { error } = await db.from('notifications').insert(
    userIds.map((u) => ({
      account_id: q.account_id,
      user_id: u,
      type: 'quotation_followup',
      quotation_id: q.id,
      contact_id: q.contact_id,
      title: text.title.slice(0, 250),
      body: text.body,
    })),
  )
  if (error) console.error('[quotations] follow-up notification failed:', error.message)
  await sendPushToAccount(db, {
    accountId: q.account_id,
    userId: maker,
    payload: { ...text, url: '/quotations', conversationId: '' },
  })
}
