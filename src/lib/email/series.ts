// ============================================================
// Email series (migration 112): automatic email sequences.
//
// A series belongs to one mailing list. Everyone who joins the list
// after the series is switched on (and, if chosen, everyone already on
// it) is enrolled and gets the steps one after another, each person on
// their own clock: step 1 at the first send window after joining, each
// later step a number of days after the one before, always inside the
// send window (chosen weekdays, one hour, in the series' time zone).
//
// Steps are email_campaigns rows with status 'series'. Sending a step
// to someone adds a row to email_campaign_recipients for that step, so
// open and click tracking, bounces and unsubscribe links work exactly
// as for campaigns, and the unique (campaign, email) row is what makes
// sure nobody gets the same step twice.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { zonedParts, zonedToUtc } from '@/lib/appointments/time'
import { fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query'

import { renderCampaignEmail, safeColor } from './campaign-render'
import {
  batchKey,
  CampaignError,
  loadSender,
  oneClickUrl,
  PAUSE_BETWEEN_BATCHES_MS,
  sendBatchWithFallback,
  siteBaseUrl,
  sleep,
  unsubscribedOf,
  unsubscribePageUrl,
  unsubscribeToken,
  uuidOrNull,
} from './campaigns'
import { MAX_BATCH, type OutgoingEmail } from './resend'

type Db = SupabaseClient

export const SERIES_STATUSES = ['draft', 'active', 'paused'] as const
export type SeriesStatus = (typeof SERIES_STATUSES)[number]

export const SERIES_COLUMNS =
  'id, name, list_id, status, send_days, send_hour, time_zone, include_existing, started_at, synced_at, error, created_by, created_at, updated_at'

export interface SeriesRow {
  id: string
  account_id?: string
  name: string
  list_id: string | null
  status: SeriesStatus
  send_days: number[]
  send_hour: number
  time_zone: string
  include_existing: boolean
  started_at: string | null
  synced_at: string | null
  error: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export const STEP_COLUMNS =
  'id, name, subject, preview_text, body, body_format, accent_color, series_id, series_position, series_delay_days, sent_count, failed_count, delivered_count, opened_count, clicked_count, bounced_count, complained_count, updated_at'

export interface StepRow {
  id: string
  name: string
  subject: string
  preview_text: string
  body: string
  body_format: 'markup' | 'html'
  accent_color: string
  series_position: number
  series_delay_days: number
}

export const ENROLLMENT_COLUMNS =
  'id, account_id, series_id, email, name, contact_id, status, joined_at, steps_sent, last_sent_at, next_send_at, stop_reason, error, created_at, updated_at'

export type EnrollmentStatus = 'active' | 'completed' | 'stopped'
export type StopReason = 'removed' | 'unsubscribed' | 'failed' | 'manual'

export interface EnrollmentRow {
  id: string
  account_id: string
  series_id: string
  email: string
  name: string
  contact_id: string | null
  status: EnrollmentStatus
  joined_at: string
  steps_sent: number
  last_sent_at: string | null
  next_send_at: string | null
  stop_reason: StopReason | null
  error: string | null
  created_at: string
  updated_at: string
}

/** Most steps in one series. */
export const MAX_STEPS = 52
/** Days a step may wait after the one before. */
export const MAX_DELAY_DAYS = 365
/** Days used for step 2 onwards when none is given. */
export const DEFAULT_DELAY_DAYS = 7
const LEASE_SECONDS = 90
/** List members added just before the last look are looked at again, in case a write was late. */
const SYNC_OVERLAP_MS = 10 * 60_000

// ------------------------------------------------------------
// Send window (pure)
// ------------------------------------------------------------

export interface SendWindow {
  /** Weekdays, 0 = Sunday. */
  days: number[]
  /** Start hour, 0 to 23; the window lasts one hour. */
  hour: number
  timeZone: string
}

export function windowOf(s: Pick<SeriesRow, 'send_days' | 'send_hour' | 'time_zone'>): SendWindow {
  return { days: s.send_days, hour: s.send_hour, timeZone: s.time_zone }
}

const DAY_MS = 86_400_000
const WEEKDAY_INDEX: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10)
}

function weekdayOfDate(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function hh(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

/**
 * The first moment at or after `from` that is inside a send window:
 * `from` itself when it already is, otherwise the start of the next one.
 */
export function nextWindowTime(from: Date, w: SendWindow): Date {
  const days = w.days.length ? w.days : [0, 1, 2, 3, 4, 5, 6]
  const today = zonedParts(from, w.timeZone).date
  for (let i = 0; i < 15; i++) {
    const date = addDays(today, i)
    if (!days.includes(weekdayOfDate(date))) continue
    const start = zonedToUtc(date, hh(w.hour), w.timeZone)
    const end = new Date(start.getTime() + 60 * 60_000)
    if (end.getTime() > from.getTime()) return start.getTime() > from.getTime() ? start : from
  }
  // Unreachable with at least one weekday; fall back to a day later.
  return new Date(from.getTime() + DAY_MS)
}

/** True when `now` is inside a send window. */
export function inWindow(now: Date, w: SendWindow): boolean {
  return nextWindowTime(now, w).getTime() === now.getTime()
}

/**
 * When a step is due. With no wait it's the first window from `base`
 * (joining, or the step before); with a wait of n days it's the first
 * window on or after the calendar day n days later.
 */
export function stepDueAt(base: Date, delayDays: number, w: SendWindow): Date {
  if (delayDays <= 0) return nextWindowTime(base, w)
  const day = addDays(zonedParts(base, w.timeZone).date, delayDays)
  return nextWindowTime(zonedToUtc(day, '00:00', w.timeZone), w)
}

/** Weekday index (0 = Sunday) of an instant in a zone. */
export function weekdayIn(at: Date, timeZone: string): number {
  return WEEKDAY_INDEX[zonedParts(at, timeZone).weekday] ?? 0
}

// ------------------------------------------------------------
// Next step for a person (pure)
// ------------------------------------------------------------

export interface NextStep {
  /** The step to send next, or null when they have had every step. */
  step: Pick<StepRow, 'id' | 'series_position' | 'series_delay_days'> | null
  /** How many steps they have had. */
  sent: number
  dueAt: Date | null
}

/**
 * The first step (in order) this person hasn't had yet, and when it's
 * due. `done` holds the ids of the steps they have had.
 */
export function nextStepFor(
  steps: Pick<StepRow, 'id' | 'series_position' | 'series_delay_days'>[],
  done: Set<string>,
  person: { joined_at: string; last_sent_at: string | null },
  w: SendWindow,
): NextStep {
  const ordered = [...steps].sort((a, b) => a.series_position - b.series_position)
  const sent = ordered.filter((s) => done.has(s.id)).length
  const step = ordered.find((s) => !done.has(s.id)) ?? null
  if (!step) return { step: null, sent, dueAt: null }
  const base = new Date(person.last_sent_at ?? person.joined_at)
  return { step, sent, dueAt: stepDueAt(base, step.series_delay_days, w) }
}

// ------------------------------------------------------------
// Input
// ------------------------------------------------------------

export interface SeriesInput {
  name?: string
  list_id?: string | null
  send_days?: number[]
  send_hour?: number
  time_zone?: string
  include_existing?: boolean
}

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** The editable fields present in a request body, checked. */
export function parseSeriesInput(body: Record<string, unknown>): SeriesInput {
  const out: SeriesInput = {}
  if ('name' in body) {
    if (typeof body.name !== 'string') throw new CampaignError('Name must be text.')
    if (body.name.length > 150) throw new CampaignError('Name is too long (at most 150 characters).')
    out.name = body.name.trim()
  }
  if ('list_id' in body) {
    if (body.list_id === null || body.list_id === '') out.list_id = null
    else {
      const id = uuidOrNull(body.list_id)
      if (!id) throw new CampaignError('Mailing list not found.', 404)
      out.list_id = id
    }
  }
  if ('send_days' in body) {
    if (!Array.isArray(body.send_days)) throw new CampaignError('Pick the days to send on.')
    const days = [...new Set(body.send_days.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort()
    if (days.length === 0) throw new CampaignError('Pick at least one day to send on.')
    out.send_days = days
  }
  if ('send_hour' in body) {
    const h = Number(body.send_hour)
    if (!Number.isInteger(h) || h < 0 || h > 23) throw new CampaignError('Pick a send time.')
    out.send_hour = h
  }
  if ('time_zone' in body) {
    if (typeof body.time_zone !== 'string' || !validTimeZone(body.time_zone) || body.time_zone.length > 64) {
      throw new CampaignError('Pick a valid time zone.')
    }
    out.time_zone = body.time_zone
  }
  if ('include_existing' in body) out.include_existing = body.include_existing === true
  return out
}

export function parseDelayDays(v: unknown): number {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 0 || n > MAX_DELAY_DAYS) {
    throw new CampaignError(`The wait must be a whole number of days from 0 to ${MAX_DELAY_DAYS}.`)
  }
  return n
}

// ------------------------------------------------------------
// Loading
// ------------------------------------------------------------

export async function loadSeries(db: Db, accountId: string, id: string): Promise<SeriesRow> {
  const { data } = await db.from('email_series').select(SERIES_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) throw new CampaignError('Series not found.', 404)
  return data as SeriesRow
}

export async function loadSteps(db: Db, seriesId: string): Promise<StepRow[]> {
  const { data, error } = await db
    .from('email_campaigns')
    .select('id, name, subject, preview_text, body, body_format, accent_color, series_position, series_delay_days')
    .eq('series_id', seriesId)
    .eq('status', 'series')
    .order('series_position')
    .order('created_at')
  if (error) throw error
  return (data as StepRow[] | null) ?? []
}

/** What stops a series from being switched on, or null when it's ready. */
export function activationProblem(series: Pick<SeriesRow, 'list_id'>, steps: Pick<StepRow, 'subject' | 'body'>[]): string | null {
  if (!series.list_id) return 'Pick the mailing list that starts the series.'
  if (steps.length === 0) return 'Add at least one email.'
  const i = steps.findIndex((s) => !s.subject.trim() || !s.body.trim())
  if (i >= 0) return `Email ${i + 1} needs a subject and a message.`
  return null
}

/** Step ids each address has had (a recipient row that isn't waiting to go). */
async function stepsDone(db: Db, stepIds: string[], emails: string[]): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>()
  if (stepIds.length === 0 || emails.length === 0) return out
  const rows = await fetchAllInChunks<{ campaign_id: string; email: string; status: string }, string>(
    emails,
    (slice, from, to) =>
      db
        .from('email_campaign_recipients')
        .select('campaign_id, email, status')
        .in('campaign_id', stepIds)
        .in('email', slice)
        .order('id')
        .range(from, to),
  )
  for (const r of rows) {
    if (r.status === 'pending') continue
    const set = out.get(r.email) ?? new Set<string>()
    set.add(r.campaign_id)
    out.set(r.email, set)
  }
  return out
}

// ------------------------------------------------------------
// Enrolling
// ------------------------------------------------------------

interface MemberRow {
  email: string
  name: string
  contact_id: string | null
  created_at: string
}

const later = (a: string, b: string) => (new Date(a).getTime() >= new Date(b).getTime() ? a : b)

/**
 * Enrols list members the series hasn't seen yet and brings back people
 * who were removed and added again (they carry on; nothing is resent).
 * Returns how many were enrolled or brought back.
 */
export async function syncEnrollments(db: Db, series: SeriesRow & { account_id: string }, now = new Date()): Promise<number> {
  if (series.status !== 'active' || !series.list_id || !series.started_at) return 0
  const cutoff = series.synced_at ? new Date(new Date(series.synced_at).getTime() - SYNC_OVERLAP_MS).toISOString() : null
  const members = await fetchAllPages<MemberRow>((from, to) => {
    let q = db
      .from('email_list_members')
      .select('email, name, contact_id, created_at')
      .eq('account_id', series.account_id)
      .eq('list_id', series.list_id as string)
    if (cutoff) q = q.gte('created_at', cutoff)
    return q.order('created_at').order('id').range(from, to)
  })

  const startedAt = series.started_at
  const wanted = members.filter((m) => series.include_existing || new Date(m.created_at) >= new Date(startedAt))
  let changed = 0

  if (wanted.length) {
    const steps = await loadSteps(db, series.id)
    const w = windowOf(series)
    const existing = await fetchAllInChunks<EnrollmentRow, string>(
      wanted.map((m) => m.email),
      (slice, from, to) =>
        db.from('email_series_enrollments').select(ENROLLMENT_COLUMNS).eq('series_id', series.id).in('email', slice).order('id').range(from, to),
    )
    const byEmail = new Map(existing.map((e) => [e.email, e]))
    const done = await stepsDone(db, steps.map((s) => s.id), wanted.map((m) => m.email))

    const fresh: Record<string, unknown>[] = []
    const back: EnrollmentRow[] = []
    for (const m of wanted) {
      const e = byEmail.get(m.email)
      if (!e) {
        const joined = later(m.created_at, startedAt)
        const next = nextStepFor(steps, done.get(m.email) ?? new Set(), { joined_at: joined, last_sent_at: null }, w)
        fresh.push({
          account_id: series.account_id,
          series_id: series.id,
          email: m.email,
          name: (m.name ?? '').slice(0, 200),
          contact_id: m.contact_id,
          status: next.step ? 'active' : 'completed',
          joined_at: joined,
          steps_sent: next.sent,
          next_send_at: next.dueAt?.toISOString() ?? null,
        })
      } else if (e.status === 'stopped' && e.stop_reason === 'removed' && new Date(m.created_at) > new Date(e.updated_at)) {
        // Added back after being removed: carry on with the steps not had yet.
        const next = nextStepFor(steps, done.get(m.email) ?? new Set(), { joined_at: e.joined_at, last_sent_at: now.toISOString() }, w)
        back.push({
          ...e,
          name: (m.name || e.name).slice(0, 200),
          contact_id: m.contact_id ?? e.contact_id,
          status: next.step ? 'active' : 'completed',
          steps_sent: next.sent,
          next_send_at: next.dueAt?.toISOString() ?? null,
          stop_reason: null,
          error: null,
          updated_at: now.toISOString(),
        })
      }
    }
    for (let i = 0; i < fresh.length; i += 500) {
      const { error } = await db
        .from('email_series_enrollments')
        .upsert(fresh.slice(i, i + 500), { onConflict: 'series_id,email', ignoreDuplicates: true })
      if (error) throw error
    }
    for (let i = 0; i < back.length; i += 500) {
      const { error } = await db.from('email_series_enrollments').upsert(back.slice(i, i + 500), { onConflict: 'id' })
      if (error) throw error
    }
    changed = fresh.length + back.length
  }

  await db.from('email_series').update({ synced_at: now.toISOString() }).eq('id', series.id)
  return changed
}

/**
 * Works out again, for everyone waiting, which step comes next and when.
 * Run after the steps or the send window change. People who had every
 * step come back when a step is added.
 */
export async function rescheduleSeries(db: Db, seriesId: string, now = new Date()): Promise<void> {
  const { data: s } = await db.from('email_series').select(`${SERIES_COLUMNS}, account_id`).eq('id', seriesId).maybeSingle()
  if (!s) return
  const series = s as SeriesRow & { account_id: string }
  const steps = await loadSteps(db, seriesId)
  const w = windowOf(series)
  const people = await fetchAllPages<EnrollmentRow>((from, to) =>
    db
      .from('email_series_enrollments')
      .select(ENROLLMENT_COLUMNS)
      .eq('series_id', seriesId)
      .in('status', ['active', 'completed'])
      .order('id')
      .range(from, to),
  )
  if (people.length === 0) return
  const done = await stepsDone(db, steps.map((x) => x.id), people.map((p) => p.email))
  const rows: EnrollmentRow[] = []
  for (const p of people) {
    const next = nextStepFor(steps, done.get(p.email) ?? new Set(), p, w)
    const status: EnrollmentStatus = next.step ? 'active' : 'completed'
    const nextAt = next.dueAt?.toISOString() ?? null
    if (status === p.status && nextAt === p.next_send_at && next.sent === p.steps_sent) continue
    rows.push({ ...p, status, next_send_at: nextAt, steps_sent: next.sent, updated_at: now.toISOString() })
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from('email_series_enrollments').upsert(rows.slice(i, i + 500), { onConflict: 'id' })
    if (error) throw error
  }
}

// ------------------------------------------------------------
// Sending
// ------------------------------------------------------------

async function takeLease(db: Db, id: string): Promise<(SeriesRow & { account_id: string }) | null> {
  const now = new Date()
  const until = new Date(now.getTime() + LEASE_SECONDS * 1000).toISOString()
  const { data } = await db
    .from('email_series')
    .update({ processing_until: until })
    .eq('id', id)
    .eq('status', 'active')
    .or(`processing_until.is.null,processing_until.lt.${now.toISOString()}`)
    .select(`${SERIES_COLUMNS}, account_id`)
    .maybeSingle()
  return (data as (SeriesRow & { account_id: string }) | null) ?? null
}

async function renewLease(db: Db, id: string): Promise<boolean> {
  const until = new Date(Date.now() + LEASE_SECONDS * 1000).toISOString()
  const { data } = await db
    .from('email_series')
    .update({ processing_until: until })
    .eq('id', id)
    .eq('status', 'active')
    .select('id')
    .maybeSingle()
  return Boolean(data)
}

export interface SeriesResult {
  enrolled: number
  sent: number
  failed: number
  stopped: number
}

/**
 * Enrols new list members, then sends every step that is due, while the
 * send window is open and the time lasts. Returns quietly when someone
 * else holds the lease or the series isn't active.
 */
export async function processSeries(db: Db, seriesId: string, budgetMs = 20_000, now = () => new Date()): Promise<SeriesResult> {
  const result: SeriesResult = { enrolled: 0, sent: 0, failed: 0, stopped: 0 }
  const series = await takeLease(db, seriesId)
  if (!series) return result
  const deadline = Date.now() + budgetMs

  try {
    result.enrolled = await syncEnrollments(db, series, now())
    const w = windowOf(series)
    if (!inWindow(now(), w)) return result

    const base = siteBaseUrl()
    if (!base) throw new CampaignError('Set NEXT_PUBLIC_SITE_URL so emails can carry an unsubscribe link.', 503)
    const sender = await loadSender(db, series.account_id)
    const steps = await loadSteps(db, series.id)
    const stepById = new Map(steps.map((s) => [s.id, s]))
    const stepIds = steps.map((s) => s.id)

    while (Date.now() < deadline) {
      const at = now()
      if (!inWindow(at, w)) break
      const { data: dueData, error } = await db
        .from('email_series_enrollments')
        .select(ENROLLMENT_COLUMNS)
        .eq('series_id', series.id)
        .eq('status', 'active')
        .lte('next_send_at', at.toISOString())
        .order('next_send_at')
        .order('id')
        .limit(MAX_BATCH)
      if (error) throw error
      const due = (dueData as EnrollmentRow[] | null) ?? []
      if (due.length === 0) break

      const emails = due.map((d) => d.email)
      const [unsub, members, done] = await Promise.all([
        unsubscribedOf(db, series.account_id, emails),
        series.list_id
          ? db.from('email_list_members').select('email').eq('list_id', series.list_id).in('email', emails)
          : Promise.resolve({ data: [] as { email: string }[] }),
        stepsDone(db, stepIds, emails),
      ])
      const onList = new Set(((members.data as { email: string }[] | null) ?? []).map((m) => m.email))

      const updates: EnrollmentRow[] = []
      const toSend: { person: EnrollmentRow; stepId: string }[] = []
      const stamp = at.toISOString()
      for (const p of due) {
        if (unsub.has(p.email)) {
          updates.push({ ...p, status: 'stopped', stop_reason: 'unsubscribed', next_send_at: null, updated_at: stamp })
          continue
        }
        if (!onList.has(p.email)) {
          updates.push({ ...p, status: 'stopped', stop_reason: 'removed', next_send_at: null, updated_at: stamp })
          continue
        }
        const next = nextStepFor(steps, done.get(p.email) ?? new Set(), p, w)
        if (!next.step) {
          updates.push({ ...p, status: 'completed', steps_sent: next.sent, next_send_at: null, updated_at: stamp })
          continue
        }
        if (next.dueAt && next.dueAt.getTime() > at.getTime()) {
          // Its timing changed since it was worked out; wait for the new time.
          updates.push({ ...p, steps_sent: next.sent, next_send_at: next.dueAt.toISOString(), updated_at: stamp })
          continue
        }
        toSend.push({ person: p, stepId: next.step.id })
      }

      // One recipient row per person and step: the record that it went.
      if (toSend.length) {
        const { error: insError } = await db.from('email_campaign_recipients').upsert(
          toSend.map((x) => ({
            account_id: series.account_id,
            campaign_id: x.stepId,
            email: x.person.email,
            name: x.person.name.slice(0, 200),
            contact_id: x.person.contact_id,
          })),
          { onConflict: 'campaign_id,email', ignoreDuplicates: true },
        )
        if (insError) throw insError
      }
      const usedSteps = [...new Set(toSend.map((x) => x.stepId))]
      const { data: recData, error: recError } = usedSteps.length
        ? await db
            .from('email_campaign_recipients')
            .select('id, campaign_id, email, status')
            .in('campaign_id', usedSteps)
            .in('email', toSend.map((x) => x.person.email))
        : { data: [], error: null }
      if (recError) throw recError
      const recipientOf = new Map(
        ((recData as { id: string; campaign_id: string; email: string; status: string }[] | null) ?? []).map((r) => [
          `${r.campaign_id}|${r.email}`,
          r,
        ]),
      )

      // Company for {company}.
      const contactIds = toSend.map((x) => x.person.contact_id).filter((x): x is string => Boolean(x))
      const companies = new Map<string, string | null>()
      if (contactIds.length) {
        const { data: cs } = await db.from('contacts').select('id, company').in('id', contactIds)
        for (const row of (cs as { id: string; company: string | null }[] | null) ?? []) companies.set(row.id, row.company)
      }

      let busy = false
      for (const stepId of usedSteps) {
        const step = stepById.get(stepId)
        if (!step) continue
        const group = toSend
          .filter((x) => x.stepId === stepId)
          .map((x) => ({ ...x, recipient: recipientOf.get(`${stepId}|${x.person.email}`) }))
          .filter((x) => x.recipient && x.recipient.status === 'pending')
        // Someone else already sent it: just move the person on.
        for (const x of toSend.filter((y) => y.stepId === stepId)) {
          const r = recipientOf.get(`${stepId}|${x.person.email}`)
          if (r && r.status !== 'pending') {
            const had = new Set(done.get(x.person.email) ?? [])
            had.add(stepId)
            const next = nextStepFor(steps, had, { joined_at: x.person.joined_at, last_sent_at: stamp }, w)
            updates.push({
              ...x.person,
              status: next.step ? 'active' : 'completed',
              steps_sent: next.sent,
              next_send_at: next.dueAt?.toISOString() ?? null,
              updated_at: stamp,
            })
          }
        }
        if (group.length === 0) continue

        const mails: OutgoingEmail[] = group.map((x) => {
          const token = unsubscribeToken(x.recipient!.id)
          const rendered = renderCampaignEmail({
            subject: step.subject,
            previewText: step.preview_text,
            body: step.body,
            bodyFormat: step.body_format,
            accentColor: safeColor(step.accent_color),
            sender,
            recipient: {
              name: x.person.name,
              email: x.person.email,
              company: x.person.contact_id ? companies.get(x.person.contact_id) : null,
            },
            unsubscribeUrl: unsubscribePageUrl(base, token),
          })
          return {
            fromName: sender.fromName,
            fromAddress: sender.fromAddress,
            to: x.person.email,
            replyTo: sender.replyTo,
            subject: rendered.subject,
            text: rendered.text,
            html: rendered.html,
            headers: {
              'List-Unsubscribe': `<${oneClickUrl(base, token)}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            },
          }
        })

        const outcomes = await sendBatchWithFallback(mails, batchKey(stepId, group.map((x) => x.recipient!.id)))
        if (outcomes === 'retry_later') {
          busy = true
          break
        }

        const sentAt = new Date().toISOString()
        const recRows = group.map((x, i) => ({
          id: x.recipient!.id,
          account_id: series.account_id,
          campaign_id: stepId,
          email: x.person.email,
          name: x.person.name.slice(0, 200),
          contact_id: x.person.contact_id,
          status: outcomes[i].id ? 'sent' : 'failed',
          provider_id: outcomes[i].id,
          error: outcomes[i].error,
          sent_at: outcomes[i].id ? sentAt : null,
        }))
        const { error: saveError } = await db.from('email_campaign_recipients').upsert(recRows, { onConflict: 'id' })
        if (saveError) throw saveError
        const sent = recRows.filter((r) => r.status === 'sent').length
        await db.rpc('email_campaign_add_counts', { p_campaign_id: stepId, p_sent: sent, p_failed: recRows.length - sent, p_skipped: 0 })
        result.sent += sent
        result.failed += recRows.length - sent

        group.forEach((x, i) => {
          if (!outcomes[i].id) {
            updates.push({
              ...x.person,
              status: 'stopped',
              stop_reason: 'failed',
              error: (outcomes[i].error ?? 'Not sent').slice(0, 300),
              next_send_at: null,
              updated_at: sentAt,
            })
            return
          }
          const had = new Set(done.get(x.person.email) ?? [])
          had.add(stepId)
          const next = nextStepFor(steps, had, { joined_at: x.person.joined_at, last_sent_at: sentAt }, w)
          updates.push({
            ...x.person,
            status: next.step ? 'active' : 'completed',
            steps_sent: next.sent,
            last_sent_at: sentAt,
            next_send_at: next.dueAt?.toISOString() ?? null,
            error: null,
            updated_at: sentAt,
          })
        })
        await sleep(PAUSE_BETWEEN_BATCHES_MS)
      }

      result.stopped += updates.filter((u) => u.status === 'stopped').length
      for (let i = 0; i < updates.length; i += 500) {
        const { error: upError } = await db.from('email_series_enrollments').upsert(updates.slice(i, i + 500), { onConflict: 'id' })
        if (upError) throw upError
      }
      if (busy) {
        await db.from('email_series').update({ error: 'The email service is busy; sending continues in a few minutes.' }).eq('id', series.id)
        return result
      }
      if (!(await renewLease(db, series.id))) return result // paused
    }
    if (series.error) await db.from('email_series').update({ error: null }).eq('id', series.id)
    return result
  } catch (err) {
    console.error('[series] sending failed:', err)
    await db
      .from('email_series')
      .update({ error: err instanceof Error ? err.message.slice(0, 500) : 'Sending failed.' })
      .eq('id', seriesId)
    return result
  } finally {
    await db.from('email_series').update({ processing_until: null }).eq('id', seriesId)
  }
}

/** For the cron job: keeps every active series going. Returns how many emails went out. */
export async function runDueSeries(db: Db, budgetMs = 12_000): Promise<number> {
  const deadline = Date.now() + budgetMs
  const { data } = await db.from('email_series').select('id').eq('status', 'active').order('updated_at').limit(50)
  let sent = 0
  for (const row of (data as { id: string }[] | null) ?? []) {
    const left = deadline - Date.now()
    if (left < 2_000) break
    sent += (await processSeries(db, row.id, left)).sent
  }
  return sent
}

// ------------------------------------------------------------
// Steps
// ------------------------------------------------------------

/** Numbers the steps 1, 2, 3... in their current order. */
export async function renumberSteps(db: Db, seriesId: string): Promise<void> {
  const steps = await loadSteps(db, seriesId)
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].series_position !== i + 1) {
      await db.from('email_campaigns').update({ series_position: i + 1 }).eq('id', steps[i].id)
    }
  }
}

/** Counts per step for the series page: how many are waiting for it. */
export function waitingPerStep(
  steps: Pick<StepRow, 'id'>[],
  people: { steps_sent: number; status: EnrollmentStatus }[],
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const s of steps) out[s.id] = 0
  for (const p of people) {
    if (p.status !== 'active') continue
    const step = steps[Math.min(p.steps_sent, steps.length - 1)]
    if (step) out[step.id] += 1
  }
  return out
}
