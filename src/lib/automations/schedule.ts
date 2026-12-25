// ============================================================
// Time based automations (migration 116).
//
// At the chosen India time, on the chosen weekdays, every contact with
// the chosen tag is put on the same queue that wait steps use
// (`automation_pending_executions`), due now. The five minute job then
// runs the steps, so there is one execution path, not two.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { addDays, dayAndMonth, fallsOn, parseContactDate } from '@/lib/automations/dates'
import { SCHEDULE_TIME } from '@/lib/automations/time-of-day'
import { isOptOutTagName } from '@/lib/broadcast-audience'
import { isFeatureEnabled } from '@/lib/features/features'
import { chunk, fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query'

/** India has no daylight saving, so a fixed offset is exact. */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000

/**
 * How long after the chosen time a run may still start. Covers a late or
 * missed job, without firing a 9 am message when the automation is
 * switched on in the afternoon.
 */
export const SCHEDULE_GRACE_MINUTES = 60

export interface ScheduleConfig {
  /** "HH:MM", India time. */
  time?: string
  /** 0 = Sunday. Empty or missing = every day. */
  days?: number[]
  tag_id?: string
  /** Date triggers: the custom field, how early, and whether it repeats. */
  field_id?: string
  days_before?: number
  once?: boolean
}

/** The India date to record if a run is due now, otherwise null. */
export function dueDate(
  config: ScheduleConfig,
  now: Date,
  lastRunOn: string | null | undefined,
): string | null {
  // A tag or a date field says who it is for.
  if (!config.time || !SCHEDULE_TIME.test(config.time) || !(config.tag_id || config.field_id)) return null

  const ist = new Date(now.getTime() + IST_OFFSET_MS)
  const today = ist.toISOString().slice(0, 10)
  if (lastRunOn && lastRunOn >= today) return null
  if (config.days && config.days.length > 0 && !config.days.includes(ist.getUTCDay())) return null

  const [hours, minutes] = config.time.split(':').map(Number)
  const late = ist.getUTCHours() * 60 + ist.getUTCMinutes() - (hours * 60 + minutes)
  return late >= 0 && late <= SCHEDULE_GRACE_MINUTES ? today : null
}

interface ScheduledAutomation {
  id: string
  account_id: string
  user_id: string
  trigger_type: string
  trigger_config: ScheduleConfig | null
  last_scheduled_on: string | null
}

/** Contacts of the account that are not tagged as opted out. */
async function allowed(db: SupabaseClient, accountId: string, contactIds: string[]): Promise<string[]> {
  if (contactIds.length === 0) return []
  const { data: tags, error } = await db.from('tags').select('id, name').eq('account_id', accountId)
  if (error) throw new Error(error.message)
  const optOutTags = (tags ?? []).filter((t) => isOptOutTagName(t.name)).map((t) => t.id as string)
  const optedOut = new Set(
    (
      await fetchAllInChunks<{ contact_id: string }, string>(optOutTags, (slice, from, to) =>
        db.from('contact_tags').select('contact_id').in('tag_id', slice).order('id').range(from, to),
      )
    ).map((row) => row.contact_id),
  )

  // Only this account's contacts, whatever the tag or field points at.
  const wanted = contactIds.filter((id) => !optedOut.has(id))
  const owned = await fetchAllInChunks<{ id: string }, string>(wanted, (slice, from, to) =>
    db
      .from('contacts')
      .select('id')
      .eq('account_id', accountId)
      .in('id', slice)
      .order('id')
      .range(from, to),
  )
  return owned.map((row) => row.id)
}

/** Contacts whose date in the chosen field is due on `target`. */
async function dateAudience(
  db: SupabaseClient,
  accountId: string,
  config: ScheduleConfig,
  target: string,
): Promise<string[]> {
  const { data: field } = await db
    .from('custom_fields')
    .select('id')
    .eq('id', config.field_id as string)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!field) return []
  const values = await fetchAllPages<{ contact_id: string; value: string | null }>((from, to) =>
    db
      .from('contact_custom_values')
      .select('contact_id, value')
      .eq('custom_field_id', config.field_id as string)
      .order('id')
      .range(from, to),
  )
  const due = values.filter((row) => {
    const date = parseContactDate(row.value)
    return date !== null && fallsOn(date, target, config.once === true)
  })
  return allowed(db, accountId, due.map((row) => row.contact_id))
}

/** Contacts with the tag, leaving out anyone tagged as opted out. */
async function audienceFor(
  db: SupabaseClient,
  accountId: string,
  tagId: string,
): Promise<string[]> {
  const tagged = await fetchAllPages<{ contact_id: string }>((from, to) =>
    db.from('contact_tags').select('contact_id').eq('tag_id', tagId).order('id').range(from, to),
  )
  return allowed(db, accountId, tagged.map((row) => row.contact_id))
}

/**
 * Send steps need a chat to send into. Returns contact id to
 * conversation id, creating the chats that don't exist yet.
 */
async function conversationsFor(
  db: SupabaseClient,
  automation: ScheduledAutomation,
  contactIds: string[],
): Promise<Map<string, string>> {
  const rows = await fetchAllInChunks<{ id: string; contact_id: string }, string>(
    contactIds,
    (slice, from, to) =>
      db
        .from('conversations')
        .select('id, contact_id')
        .eq('account_id', automation.account_id)
        .in('contact_id', slice)
        .order('id')
        .range(from, to),
  )
  const map = new Map(rows.map((r) => [r.contact_id, r.id]))

  const missing = contactIds.filter((id) => !map.has(id))
  for (const slice of chunk(missing)) {
    const { data, error } = await db
      .from('conversations')
      .insert(
        slice.map((contact_id) => ({
          account_id: automation.account_id,
          user_id: automation.user_id,
          contact_id,
        })),
      )
      .select('id, contact_id')
    // A chat opened by an incoming message in the same moment: that
    // contact's run reports "no conversation" in the log.
    if (error) console.error('[automations] schedule: chat create failed:', error.message)
    for (const row of data ?? []) map.set(row.contact_id as string, row.id as string)
  }
  return map
}

async function queueRun(
  db: SupabaseClient,
  automation: ScheduledAutomation,
  contactIds: string[],
  event: string,
  vars?: Record<string, string>,
) {
  if (contactIds.length === 0) return 0
  const conversations = await conversationsFor(db, automation, contactIds)

  let queued = 0
  for (const slice of chunk(contactIds)) {
    const { data: logs, error: logErr } = await db
      .from('automation_logs')
      .insert(
        slice.map((contact_id) => ({
          automation_id: automation.id,
          account_id: automation.account_id,
          user_id: automation.user_id,
          contact_id,
          trigger_event: event,
          steps_executed: [],
          // As in the engine: success only once the steps have run.
          status: 'failed',
        })),
      )
      .select('id, contact_id')
    if (logErr || !logs) {
      console.error('[automations] schedule: log create failed:', logErr?.message)
      continue
    }
    const runAt = new Date().toISOString()
    const { error } = await db.from('automation_pending_executions').insert(
      logs.map((log) => ({
        automation_id: automation.id,
        account_id: automation.account_id,
        user_id: automation.user_id,
        contact_id: log.contact_id,
        log_id: log.id,
        parent_step_id: null,
        branch: null,
        next_step_position: 0,
        context: { conversation_id: conversations.get(log.contact_id as string), ...(vars ? { vars } : {}) },
        run_at: runAt,
        status: 'pending',
      })),
    )
    if (error) console.error('[automations] schedule: queue failed:', error.message)
    else queued += logs.length
  }
  return queued
}

/** Start every time based automation that is due. Returns runs queued. */
export async function runDueSchedules(db: SupabaseClient, now: Date = new Date()): Promise<number> {
  const { data, error } = await db
    .from('automations')
    .select('id, account_id, user_id, trigger_type, trigger_config, last_scheduled_on')
    .in('trigger_type', ['time_based', 'date_based'])
    .eq('is_active', true)
  if (error) throw new Error(error.message)

  let queued = 0
  for (const automation of (data ?? []) as ScheduledAutomation[]) {
    const config = automation.trigger_config ?? {}
    const today = dueDate(config, now, automation.last_scheduled_on)
    if (!today) continue
    try {
      if (!(await isFeatureEnabled(db, automation.account_id, 'automations'))) continue

      // Claim the day first: a second job running at the same moment
      // matches no row, so nobody is messaged twice.
      const { data: claimed, error: claimErr } = await db
        .from('automations')
        .update({ last_scheduled_on: today })
        .eq('id', automation.id)
        .or(`last_scheduled_on.is.null,last_scheduled_on.lt.${today}`)
        .select('id')
      if (claimErr) throw new Error(claimErr.message)
      if (!claimed || claimed.length === 0) continue

      let count: number
      if (automation.trigger_type === 'date_based') {
        const target = addDays(today, Number(config.days_before) || 0)
        const ids = await dateAudience(db, automation.account_id, config, target)
        count = await queueRun(db, automation, ids, 'date_based', { date: dayAndMonth(target) })
      } else {
        const ids = await audienceFor(db, automation.account_id, config.tag_id as string)
        count = await queueRun(db, automation, ids, 'time_based')
      }
      queued += count
      if (count > 0) {
        await db.rpc('increment_automation_execution_count', { p_automation_id: automation.id })
      }
    } catch (err) {
      console.error('[automations] schedule failed:', automation.id, err)
    }
  }
  return queued
}
