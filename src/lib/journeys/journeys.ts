// ============================================================
// Campaigns (migration 122): starting, stopping and sending.
//
// Starting freezes the list of people. Each then moves through the
// steps on their own: the gap between two steps counts from when the
// earlier one went out, so stopping and starting again never releases
// a pile of overdue messages at once. A row in
// marketing_campaign_sends is claimed before every send, so nobody
// gets the same step twice. Runs with the service role; every query is
// scoped to the account.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { sendAutomationEmail } from '@/lib/automations/email-step'
import { engineSendTemplate } from '@/lib/automations/meta-send'
import { escapeHtml } from '@/lib/email/campaign-render'
import { fetchTaggedContactIds, isOptOutTagName, resolveAudienceContacts } from '@/lib/broadcast-audience'
import { isFeatureEnabled } from '@/lib/features/features'
import { chunk, fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query'
import { findOrCreateConversationRow } from '@/lib/whatsapp/resolve-conversation'
import type { Contact } from '@/types'

import {
  MAX_PEOPLE,
  conditionMet,
  dueAt,
  fillWords,
  parseAudience,
  pickJoiners,
  startProblem,
  type Channel,
  type JourneyAudience,
  type JourneyStatus,
  type StepInput,
} from './plan'

type Db = SupabaseClient

export const JOURNEY_COLUMNS =
  'id, account_id, name, status, audience, stop_on_reply, auto_join, send_hour, time_zone, started_at, created_by, created_at, updated_at'
export const STEP_COLUMNS =
  'id, position, day_offset, channel, template_name, template_language, template_params, subject, body, body_format, condition, condition_position'

export interface JourneyRow {
  id: string
  account_id: string
  name: string
  status: JourneyStatus
  audience: JourneyAudience
  stop_on_reply: boolean
  /** Contacts who come to match while it runs join it. */
  auto_join: boolean
  send_hour: number
  time_zone: string
  started_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface StepRow extends StepInput {
  id: string
  position: number
}

export class JourneyError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

export async function loadJourney(db: Db, accountId: string, id: string): Promise<JourneyRow> {
  const { data, error } = await db
    .from('marketing_campaigns')
    .select(JOURNEY_COLUMNS)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new JourneyError('Campaign not found.', 404)
  return data as JourneyRow
}

export async function loadSteps(db: Db, journeyId: string): Promise<StepRow[]> {
  const { data, error } = await db
    .from('marketing_campaign_steps')
    .select(STEP_COLUMNS)
    .eq('campaign_id', journeyId)
    .order('position')
  if (error) throw error
  return (data as StepRow[] | null) ?? []
}

export async function optOutTagIds(db: Db, accountId: string): Promise<string[]> {
  const { data, error } = await db.from('tags').select('id, name').eq('account_id', accountId)
  if (error) throw error
  return ((data ?? []) as { id: string; name: string }[]).filter((t) => isOptOutTagName(t.name)).map((t) => t.id)
}

async function checkReady(db: Db, journey: JourneyRow, steps: StepRow[]): Promise<void> {
  const problem = startProblem(steps, parseAudience(journey.audience), journey.stop_on_reply)
  if (problem) throw new JourneyError(problem)
  await checkChannels(db, journey.account_id, steps)
}

/** Can this account send these messages: WhatsApp, templates, email. */
export async function checkChannels(db: Db, accountId: string, steps: StepInput[]): Promise<void> {
  const whatsapp = steps.filter((s) => s.channel === 'whatsapp')
  if (whatsapp.length) {
    const { data: config } = await db
      .from('whatsapp_config')
      .select('id')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!config) throw new JourneyError('Connect WhatsApp in Settings first.')
    const { data } = await db
      .from('message_templates')
      .select('name, language, status')
      .eq('account_id', accountId)
      .in('name', whatsapp.map((s) => s.template_name as string))
    const templates = (data ?? []) as { name: string; language: string | null; status: string | null }[]
    for (const s of whatsapp) {
      const ok = templates.some(
        (t) => t.name === s.template_name && t.status === 'APPROVED' && (!s.template_language || t.language === s.template_language),
      )
      if (!ok) throw new JourneyError(`The WhatsApp template "${s.template_name}" is not approved.`)
    }
  }
  if (steps.some((s) => s.channel === 'email') && !(await isFeatureEnabled(db, accountId, 'email_marketing'))) {
    throw new JourneyError('Email marketing is switched off for this plan.')
  }
}

/**
 * Starts a draft, or carries on a stopped campaign. `userDb` is the
 * signed in user's client, which the audience rules are read with.
 */
export async function startJourney(db: Db, userDb: Db, journey: JourneyRow): Promise<void> {
  if (journey.status !== 'draft' && journey.status !== 'stopped') {
    throw new JourneyError('This campaign cannot be started.', 409)
  }
  const steps = await loadSteps(db, journey.id)
  await checkReady(db, journey, steps)

  let people: Contact[] = []
  const firstStart = journey.status === 'draft'
  if (firstStart) {
    const audience = parseAudience(journey.audience)
    const found = await resolveAudienceContacts(
      userDb,
      { ...audience, excludeTagIds: await optOutTagIds(db, journey.account_id) },
      async () => [],
    )
    people = found.filter((c) => c.account_id === journey.account_id)
    if (people.length === 0 && !journey.auto_join) throw new JourneyError('No contacts match. Choose who receives the campaign.')
    if (people.length > MAX_PEOPLE) throw new JourneyError(`A campaign can have at most ${MAX_PEOPLE} contacts.`)
  }

  const now = new Date()
  // Only one of two clicks wins.
  const { data: moved, error } = await db
    .from('marketing_campaigns')
    .update({
      status: 'running',
      started_at: journey.started_at ?? now.toISOString(),
      updated_at: now.toISOString(),
    })
    .eq('id', journey.id)
    .eq('status', journey.status)
    .select('id')
  if (error) throw error
  if (!moved?.length) throw new JourneyError('This campaign has just been changed. Reload the page.', 409)
  if (!firstStart) return

  try {
    await addPeople(db, journey, steps[0], people.map((c) => c.id), now)
  } catch (err) {
    await db.from('marketing_campaigns').update({ status: 'draft', started_at: null }).eq('id', journey.id)
    throw err
  }
}

/** Puts contacts at the first message, counted from `now`. */
async function addPeople(db: Db, journey: JourneyRow, first: StepRow, contactIds: string[], now = new Date()) {
  const due = dueAt(now, first.day_offset, journey.send_hour, journey.time_zone).toISOString()
  for (const part of chunk(contactIds, 500)) {
    const { error } = await db.from('marketing_campaign_people').upsert(
      part.map((id) => ({
        account_id: journey.account_id,
        campaign_id: journey.id,
        contact_id: id,
        next_send_at: due,
      })),
      { onConflict: 'campaign_id,contact_id', ignoreDuplicates: true },
    )
    if (error) throw error
  }
}

export async function stopJourney(db: Db, journey: JourneyRow): Promise<void> {
  const { data, error } = await db
    .from('marketing_campaigns')
    .update({ status: 'stopped', updated_at: new Date().toISOString() })
    .eq('id', journey.id)
    .eq('status', 'running')
    .select('id')
  if (error) throw error
  if (!data?.length) throw new JourneyError('This campaign is not running.', 409)
}

// ------------------------------------------------------------
// Sending (the five minute job)
// ------------------------------------------------------------

interface Person {
  id: string
  contact_id: string
  next_position: number
}

interface Outcome {
  status: 'sent' | 'skipped' | 'failed'
  error?: string | null
  message_id?: string | null
  email_id?: string | null
}

async function deliver(db: Db, journey: JourneyRow, step: StepRow, contact: Contact): Promise<Outcome> {
  try {
    if (step.channel === 'email') {
      if (!contact.email?.trim()) return { status: 'skipped', error: 'No email address' }
      let emailId: string | null = null
      const result = await sendAutomationEmail(
        db,
        journey.account_id,
        contact.id,
        {
          subject: fillWords(step.subject, contact),
          body: fillWords(step.body, contact, step.body_format === 'html' ? escapeHtml : undefined),
          bodyFormat: step.body_format,
        },
        (id) => (emailId = id),
      )
      return result === 'email sent' ? { status: 'sent', email_id: emailId } : { status: 'skipped', error: result }
    }
    if (!contact.phone?.trim()) return { status: 'skipped', error: 'No WhatsApp number' }
    const userId = journey.created_by ?? contact.user_id
    const conversation = await findOrCreateConversationRow(db, journey.account_id, contact.id, userId)
    const { whatsapp_message_id } = await engineSendTemplate({
      accountId: journey.account_id,
      userId,
      conversationId: conversation.id,
      contactId: contact.id,
      templateName: step.template_name as string,
      language: step.template_language ?? undefined,
      params: step.template_params.map((p) => fillWords(p, contact)),
    })
    return { status: 'sent', message_id: whatsapp_message_id }
  } catch (err) {
    return { status: 'failed', error: (err instanceof Error ? err.message : String(err)).slice(0, 500) }
  }
}

/** Has the contact written to us on WhatsApp since then? */
async function repliedSince(db: Db, accountId: string, contactId: string, since: string): Promise<boolean> {
  const { data: chats, error } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
  if (error) throw error
  const ids = ((chats ?? []) as { id: string }[]).map((c) => c.id)
  if (ids.length === 0) return false
  const { data, error: messageError } = await db
    .from('messages')
    .select('id')
    .in('conversation_id', ids)
    .eq('sender_type', 'customer')
    .gt('created_at', since)
    .limit(1)
  if (messageError) throw messageError
  return Boolean(data?.length)
}

/** Replied to anything this campaign sent them. */
async function repliedToJourney(db: Db, journey: JourneyRow, contactId: string): Promise<boolean> {
  const { data, error } = await db
    .from('marketing_campaign_sends')
    .select('sent_at')
    .eq('campaign_id', journey.id)
    .eq('contact_id', contactId)
    .eq('status', 'sent')
    .order('sent_at')
    .limit(1)
  if (error) throw error
  const first = (data?.[0] as { sent_at: string | null } | undefined)?.sent_at
  return first ? repliedSince(db, journey.account_id, contactId, first) : false
}

/** Whether this contact gets a message that has a condition. */
async function matches(db: Db, journey: JourneyRow, steps: StepRow[], step: StepRow, contactId: string) {
  if (step.condition === 'always') return true
  const earlier = steps[(step.condition_position ?? 0) - 1]
  if (!earlier) return false
  const { data, error } = await db
    .from('marketing_campaign_sends')
    .select('status, channel, message_id, sent_at, opened_at, clicked_at')
    .eq('step_id', earlier.id)
    .eq('contact_id', contactId)
    .maybeSingle()
  if (error) throw error
  const send = data as {
    status: string
    channel: Channel
    message_id: string | null
    sent_at: string | null
    opened_at: string | null
    clicked_at: string | null
  } | null
  const facts = { sent: send?.status === 'sent', read: false, clicked: false, replied: false }
  if (send && facts.sent) {
    if (send.channel === 'email') {
      facts.read = Boolean(send.opened_at || send.clicked_at)
      facts.clicked = Boolean(send.clicked_at)
    } else {
      if (send.message_id) {
        const { data: message } = await db
          .from('messages')
          .select('status')
          .eq('message_id', send.message_id)
          .limit(1)
        const status = (message?.[0] as { status?: string } | undefined)?.status
        // Accepted at first and never delivered: they did not get it.
        if (status === 'failed') facts.sent = false
        facts.read = status === 'read'
      }
      if (send.sent_at) facts.replied = await repliedSince(db, journey.account_id, contactId, send.sent_at)
    }
  }
  return conditionMet(step.condition, facts)
}

/** One person's next step. Returns true when a message was attempted. */
async function advance(
  db: Db,
  journey: JourneyRow,
  steps: StepRow[],
  person: Person,
  optedOut: Set<string>,
): Promise<boolean> {
  const update = async (values: Record<string, unknown>) => {
    const { error } = await db.from('marketing_campaign_people').update(values).eq('id', person.id)
    if (error) throw error
  }
  const step = steps[person.next_position - 1]
  if (!step) {
    await update({ status: 'completed', next_send_at: null })
    return false
  }
  const { data } = await db
    .from('contacts')
    .select('*')
    .eq('id', person.contact_id)
    .eq('account_id', journey.account_id)
    .maybeSingle()
  const contact = data as Contact | null
  if (!contact || optedOut.has(contact.id)) {
    await update({ status: 'stopped', stop_reason: contact ? 'opted_out' : 'removed', next_send_at: null })
    return false
  }

  if (journey.stop_on_reply && (await repliedToJourney(db, journey, contact.id))) {
    await update({ status: 'stopped', stop_reason: 'replied', next_send_at: null })
    return false
  }
  const wanted = await matches(db, journey, steps, step, contact.id)

  const { data: claim, error: claimError } = await db
    .from('marketing_campaign_sends')
    .insert({
      account_id: journey.account_id,
      campaign_id: journey.id,
      step_id: step.id,
      contact_id: contact.id,
      channel: step.channel as Channel,
      status: wanted ? 'sending' : 'filtered',
    })
    .select('id')
    .single()
  // 23505: claimed before, so it is not sent again.
  if (claimError && claimError.code !== '23505') throw claimError

  if (claim && wanted) {
    const outcome = await deliver(db, journey, step, contact)
    await db
      .from('marketing_campaign_sends')
      .update({
        status: outcome.status,
        error: outcome.error ?? null,
        message_id: outcome.message_id ?? null,
        email_id: outcome.email_id ?? null,
        sent_at: outcome.status === 'sent' ? new Date().toISOString() : null,
      })
      .eq('id', (claim as { id: string }).id)
  }

  const next = steps[person.next_position]
  await update(
    next
      ? {
          next_position: person.next_position + 1,
          next_send_at: dueAt(new Date(), next.day_offset - step.day_offset, journey.send_hour, journey.time_zone).toISOString(),
        }
      : { status: 'completed', next_send_at: null },
  )
  return Boolean(claim) && wanted
}

/**
 * Adds the contacts who have come to match since the start. Each begins
 * at the first message, counted from now. Someone who was in the
 * campaign before, even if stopped, does not come in again.
 */
export async function joinNewPeople(db: Db, journey: JourneyRow, steps: StepRow[], optedOut: Set<string>): Promise<void> {
  if (!steps.length || !journey.started_at) return
  const audience = parseAudience(journey.audience)
  let matching: string[]
  if (audience.type === 'all') {
    // Older contacts were taken in at the start. The ten minutes cover
    // one saved while the list was being read.
    const since = new Date(Date.parse(journey.started_at) - 10 * 60_000).toISOString()
    const rows = await fetchAllPages<{ id: string }>((from, to) =>
      db
        .from('contacts')
        .select('id')
        .eq('account_id', journey.account_id)
        .gte('created_at', since)
        .order('id')
        .range(from, to),
    )
    matching = rows.map((r) => r.id)
  } else {
    matching = [...(await fetchTaggedContactIds(db, audience.tagIds))]
  }
  if (matching.length === 0) return

  const known = new Set(
    (
      await fetchAllPages<{ contact_id: string }>((from, to) =>
        db.from('marketing_campaign_people').select('contact_id').eq('campaign_id', journey.id).order('id').range(from, to),
      )
    ).map((r) => r.contact_id),
  )
  const joiners = pickJoiners(matching, known, optedOut)
  if (joiners.length === 0) return
  // Read with the service role, so make sure they are this account's.
  const own = await fetchAllInChunks<{ id: string }, string>(joiners, (slice, from, to) =>
    db.from('contacts').select('id').eq('account_id', journey.account_id).in('id', slice).order('id').range(from, to),
  )
  await addPeople(db, journey, steps[0], own.map((c) => c.id))
}

/** Sends what is due on one campaign until `deadline`. */
async function processJourney(db: Db, journey: JourneyRow, deadline: number): Promise<number> {
  const steps = await loadSteps(db, journey.id)
  const tags = await optOutTagIds(db, journey.account_id)
  const optedOut = new Set(
    (
      await fetchAllInChunks<{ contact_id: string }, string>(tags, (slice, from, to) =>
        db.from('contact_tags').select('contact_id').in('tag_id', slice).order('id').range(from, to),
      )
    ).map((r) => r.contact_id),
  )

  if (journey.auto_join) {
    try {
      await joinNewPeople(db, journey, steps, optedOut)
    } catch (err) {
      // Those already in it still get their messages.
      console.error('[journeys] joining failed:', journey.id, err)
    }
  }

  const { data, error } = await db
    .from('marketing_campaign_people')
    .select('id, contact_id, next_position')
    .eq('campaign_id', journey.id)
    .eq('status', 'active')
    .lte('next_send_at', new Date().toISOString())
    .order('next_send_at')
    .limit(100)
  if (error) throw error

  let attempted = 0
  let looked = 0
  for (const person of (data ?? []) as Person[]) {
    if (Date.now() >= deadline) break
    // Stop pressed while sending.
    if (looked++ % 10 === 0) {
      const { data: now } = await db.from('marketing_campaigns').select('status').eq('id', journey.id).maybeSingle()
      if ((now as { status?: string } | null)?.status !== 'running') return attempted
    }
    if (await advance(db, journey, steps, person, optedOut)) attempted++
  }

  // It stays open for the next contact who matches.
  if (journey.auto_join) return attempted
  const { count, error: countError } = await db
    .from('marketing_campaign_people')
    .select('id', { count: 'exact', head: true })
    .eq('campaign_id', journey.id)
    .eq('status', 'active')
  if (!countError && count === 0) {
    await db.from('marketing_campaigns').update({ status: 'completed' }).eq('id', journey.id).eq('status', 'running')
  }
  return attempted
}

export async function runDueJourneys(db: Db, budgetMs: number): Promise<number> {
  const deadline = Date.now() + budgetMs
  const rows = await fetchAllPages<JourneyRow>((from, to) =>
    db.from('marketing_campaigns').select(JOURNEY_COLUMNS).eq('status', 'running').order('updated_at').range(from, to),
  )
  let attempted = 0
  for (const journey of rows) {
    if (Date.now() >= deadline) break
    if (!(await isFeatureEnabled(db, journey.account_id, 'automations'))) continue

    const nowIso = new Date().toISOString()
    const { data: claimed } = await db
      .from('marketing_campaigns')
      // updated_at moves it to the back of the queue for the next pass.
      .update({ processing_until: new Date(Date.now() + 90_000).toISOString(), updated_at: nowIso })
      .eq('id', journey.id)
      .eq('status', 'running')
      .or(`processing_until.is.null,processing_until.lt.${nowIso}`)
      .select('id')
    if (!claimed?.length) continue

    try {
      attempted += await processJourney(db, journey, deadline)
    } catch (err) {
      console.error('[journeys] send failed:', journey.id, err)
    } finally {
      await db.from('marketing_campaigns').update({ processing_until: null }).eq('id', journey.id)
    }
  }
  return attempted
}
