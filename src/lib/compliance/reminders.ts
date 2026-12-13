// ============================================================
// Compliance reminders (migration 095). Server only.
//
//   loadReminderRecipients   the clients a reminder goes to
//   runComplianceReminders   the 5 minute job: within each reminder's
//                            window, one WhatsApp template per client
//                            per due date
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { isOptOutTagName } from '@/lib/broadcast-audience'
import { isFeatureEnabled } from '@/lib/features/features'
import { indiaDate } from '@/lib/invoices/gst'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { complianceValues, dueDateInWindow, fillTitle, formatDue, type ReminderSchedule } from './calendar'

export interface ComplianceReminderRow extends ReminderSchedule {
  id: string
  account_id: string
  preset: string | null
  title: string
  tag_ids: string[]
  template_name: string | null
  template_language: string | null
  enabled: boolean
  last_error: string | null
}

export interface Recipient {
  id: string
  name: string | null
  phone: string | null
  whatsapp_phone: string | null
}

/**
 * True when the account has a WhatsApp number connected. Accounts
 * without one (demo companies, new sign ups) are skipped, so nothing is
 * logged as failed.
 */
export async function hasWhatsApp(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('whatsapp_config').select('id').eq('account_id', accountId).limit(1).maybeSingle()
  return !!data
}

/** Sends per 5 minute run, across all accounts. The rest go next run. */
const SENDS_PER_RUN = 60
/** A failed send is tried again on later days, this many times in all. */
const MAX_ATTEMPTS = 3

/** Reminders go out between 10 am and 7 pm India time. */
export function isReminderHour(now = new Date()): boolean {
  const h = new Date(now.getTime() + 5.5 * 3_600_000).getUTCHours()
  return h >= 10 && h < 19
}

const chunks = <T,>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size))

/**
 * Contacts with any of the tags, leaving out anyone tagged as opted out
 * (STOP, unsubscribed, DND...).
 */
export async function loadReminderRecipients(db: SupabaseClient, accountId: string, tagIds: string[]): Promise<Recipient[]> {
  if (!tagIds.length) return []
  const { data: links } = await db.from('contact_tags').select('contact_id').in('tag_id', tagIds).limit(5000)
  const ids = [...new Set(((links ?? []) as { contact_id: string }[]).map((l) => l.contact_id))]
  if (!ids.length) return []

  const { data: tags } = await db.from('tags').select('id, name').eq('account_id', accountId)
  const optOutTagIds = ((tags ?? []) as { id: string; name: string }[]).filter((t) => isOptOutTagName(t.name)).map((t) => t.id)
  const optedOut = new Set<string>()
  if (optOutTagIds.length) {
    const { data: out } = await db.from('contact_tags').select('contact_id').in('tag_id', optOutTagIds).limit(5000)
    for (const o of (out ?? []) as { contact_id: string }[]) optedOut.add(o.contact_id)
  }

  const people: Recipient[] = []
  for (const part of chunks(ids.filter((id) => !optedOut.has(id)), 300)) {
    const { data } = await db
      .from('contacts')
      .select('*')
      .eq('account_id', accountId)
      .in('id', part)
    for (const c of (data ?? []) as Record<string, unknown>[]) {
      people.push({
        id: c.id as string,
        name: (c.name as string | null) ?? null,
        phone: (c.phone as string | null) ?? null,
        whatsapp_phone: (c.whatsapp_phone as string | null) ?? null,
      })
    }
  }
  return people
}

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
}

async function approvedTemplate(db: SupabaseClient, r: ComplianceReminderRow): Promise<Template | null> {
  if (!r.template_name) return null
  let q = db
    .from('message_templates')
    .select('body_text, language')
    .eq('account_id', r.account_id)
    .eq('name', r.template_name)
    .eq('status', 'APPROVED')
  if (r.template_language) q = q.eq('language', r.template_language)
  const { data } = await q.limit(1).maybeSingle()
  return (data as Template | null) ?? null
}

function variableCount(text: string): number {
  let max = 0
  for (const m of text.matchAll(/\{\{(\d+)\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

/** One template message to one client. Returns null when sent, else why not. */
async function sendOne(
  db: SupabaseClient,
  r: ComplianceReminderRow,
  template: Template,
  person: Recipient,
  values: { what: string; due: string; business: string },
): Promise<string | null> {
  try {
    const e164 = normalizeStorePhone(person.whatsapp_phone || person.phone || '', '91')
    if (!e164) return 'No WhatsApp number on this contact.'
    const { conversationId } = await resolveConversationByPhone(db, r.account_id, e164, person.name)
    const firstName = (person.name ?? '').trim().split(/\s+/)[0] ?? ''
    const body = complianceValues(variableCount(template.body_text), { name: firstName, ...values }).map((v) => cleanTemplateValue(v))
    await sendMessageToConversation(db, r.account_id, {
      conversationId,
      messageType: 'template',
      templateName: r.template_name!,
      templateLanguage: r.template_language || template.language || 'en',
      templateParams: body,
      templateMessageParams: { body },
    })
    return null
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300)
  }
}

/**
 * Claims one client for one due date: a new row, or a failed one from an
 * earlier day. Only one run gets the claim, so nobody is sent twice.
 */
async function claim(
  db: SupabaseClient,
  r: ComplianceReminderRow,
  contactId: string,
  due: string,
  today: string,
  existing: { id: string; status: string; tried_on: string; attempts: number } | undefined,
  now: Date,
): Promise<string | null> {
  if (!existing) {
    const { data } = await db
      .from('compliance_reminder_sends')
      .insert({ account_id: r.account_id, reminder_id: r.id, contact_id: contactId, due_date: due, tried_on: today })
      .select('id')
      .maybeSingle()
    return (data as { id: string } | null)?.id ?? null
  }
  if (existing.status === 'sent' || existing.tried_on >= today || existing.attempts >= MAX_ATTEMPTS) return null
  const { data } = await db
    .from('compliance_reminder_sends')
    .update({ status: 'sending', tried_on: today, attempts: existing.attempts + 1, updated_at: now.toISOString() })
    .eq('id', existing.id)
    .eq('tried_on', existing.tried_on)
    .neq('status', 'sent')
    .select('id')
    .maybeSingle()
  return (data as { id: string } | null)?.id ?? null
}

/** The 5 minute job. Returns how many reminders were sent. */
export async function runComplianceReminders(db: SupabaseClient, now = new Date()): Promise<number> {
  if (!isReminderHour(now)) return 0
  const { data: rows, error } = await db
    .from('compliance_reminders')
    .select('*')
    .eq('enabled', true)
    .not('template_name', 'is', null)
    .limit(500)
  if (error || !rows?.length) return 0 // none on, or migration 095 not run

  const today = indiaDate(now)
  const accountOk = new Map<string, boolean>()
  const names = new Map<string, string>()
  let budget = SENDS_PER_RUN
  let sent = 0

  for (const r of rows as ComplianceReminderRow[]) {
    if (budget <= 0) break
    const due = dueDateInWindow(r, today)
    if (!due) continue

    if (!accountOk.has(r.account_id)) {
      const blocked = isBlocked(await getAccountAccessState(db, r.account_id))
      accountOk.set(
        r.account_id,
        !blocked && (await isFeatureEnabled(db, r.account_id, 'compliance')) && (await hasWhatsApp(db, r.account_id)),
      )
    }
    if (!accountOk.get(r.account_id)) continue

    const people = await loadReminderRecipients(db, r.account_id, r.tag_ids)
    if (!people.length) continue
    const { data: done } = await db
      .from('compliance_reminder_sends')
      .select('id, contact_id, status, tried_on, attempts')
      .eq('reminder_id', r.id)
      .eq('due_date', due)
    const byContact = new Map(
      ((done ?? []) as { id: string; contact_id: string; status: string; tried_on: string; attempts: number }[]).map((d) => [d.contact_id, d]),
    )
    const waiting = people.filter((p) => {
      const d = byContact.get(p.id)
      return !d || (d.status !== 'sent' && d.tried_on < today && d.attempts < MAX_ATTEMPTS)
    })
    if (!waiting.length) continue

    const template = await approvedTemplate(db, r)
    if (!template) {
      const reason = `The template "${r.template_name}" is not approved yet.`
      if (r.last_error !== reason) await db.from('compliance_reminders').update({ last_error: reason }).eq('id', r.id)
      continue
    }
    if (!names.has(r.account_id)) names.set(r.account_id, await businessName(db, r.account_id))
    const values = { what: fillTitle(r.title, due), due: formatDue(due), business: names.get(r.account_id) ?? '' }

    let lastError: string | null = null
    for (const person of waiting) {
      if (budget <= 0) break
      const sendId = await claim(db, r, person.id, due, today, byContact.get(person.id), now)
      if (!sendId) continue
      budget--
      const reason = await sendOne(db, r, template, person, values)
      await db
        .from('compliance_reminder_sends')
        .update({ status: reason ? 'failed' : 'sent', error: reason, updated_at: new Date().toISOString() })
        .eq('id', sendId)
      if (reason) lastError = `${person.name || 'A client'}: ${reason}`
      else sent++
    }
    if (lastError !== r.last_error) {
      await db.from('compliance_reminders').update({ last_error: lastError }).eq('id', r.id)
    }
  }
  return sent
}
