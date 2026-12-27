// ============================================================
// Campaign results (migration 123): reading them, and recording the
// email events Resend sends to the email webhook. Runs with the service
// role; reads are scoped to the account.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import type { TrackingEvent } from '@/lib/email/tracking'
import { fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query'

import { stepResults, type SendRecord, type StepResult, type WhatsAppStatus } from './results'

type Db = SupabaseClient

export async function loadResults(db: Db, accountId: string, journeyId: string): Promise<Record<string, StepResult>> {
  const sends = await fetchAllPages<SendRecord>((from, to) =>
    db
      .from('marketing_campaign_sends')
      .select(
        'step_id, contact_id, channel, status, error, message_id, sent_at, delivered_at, opened_at, clicked_at, bounced_at',
      )
      .eq('campaign_id', journeyId)
      .eq('account_id', accountId)
      .order('id')
      .range(from, to),
  )

  const whatsappSends = sends.filter((s) => s.message_id && s.sent_at)
  const statuses = new Map<string, WhatsAppStatus>()
  const replies = new Map<string, number[]>()
  if (whatsappSends.length) {
    const messages = await fetchAllInChunks<
      { message_id: string; status: string | null; error_title: string | null; error_details: string | null },
      string
    >(
      whatsappSends.map((s) => s.message_id as string),
      (slice, from, to) =>
        db
          .from('messages')
          .select('message_id, status, error_title, error_details')
          .in('message_id', slice)
          .order('id')
          .range(from, to),
    )
    for (const m of messages) statuses.set(m.message_id, { status: m.status, error: m.error_details ?? m.error_title })

    const conversations = await fetchAllInChunks<{ id: string; contact_id: string }, string>(
      [...new Set(whatsappSends.map((s) => s.contact_id))],
      (slice, from, to) =>
        db
          .from('conversations')
          .select('id, contact_id')
          .eq('account_id', accountId)
          .in('contact_id', slice)
          .order('id')
          .range(from, to),
    )
    const contactOf = new Map(conversations.map((c) => [c.id, c.contact_id]))
    const since = whatsappSends.map((s) => s.sent_at as string).sort()[0]
    const incoming = await fetchAllInChunks<{ conversation_id: string; created_at: string }, string>(
      [...contactOf.keys()],
      (slice, from, to) =>
        db
          .from('messages')
          .select('conversation_id, created_at')
          .in('conversation_id', slice)
          .eq('sender_type', 'customer')
          .gt('created_at', since)
          .order('id')
          .range(from, to),
    )
    for (const m of incoming) {
      const contact = contactOf.get(m.conversation_id)
      if (!contact) continue
      const list = replies.get(contact) ?? []
      list.push(Date.parse(m.created_at))
      replies.set(contact, list)
    }
  }
  return stepResults(sends, statuses, replies)
}

const isUnsubscribeLink = (url: string | null) => /\/(unsubscribe\/|api\/email\/unsubscribe)/i.test(url ?? '')

/**
 * Records one Resend event on a campaign email. Returns false when the
 * email is not from a campaign.
 */
export async function recordJourneyEmailEvent(db: Db, e: TrackingEvent): Promise<boolean> {
  const { data, error } = await db
    .from('marketing_campaign_sends')
    .select('id, account_id, contact_id')
    .eq('email_id', e.providerId)
    .maybeSingle()
  if (error) throw error
  const send = data as { id: string; account_id: string; contact_id: string } | null
  if (!send) return false

  const at = e.at ?? new Date().toISOString()
  // Only the first time each thing happened is kept.
  const first = async (column: 'delivered_at' | 'opened_at' | 'clicked_at' | 'bounced_at') => {
    const { error: updateError } = await db
      .from('marketing_campaign_sends')
      .update({ [column]: at })
      .eq('id', send.id)
      .is(column, null)
    if (updateError) throw updateError
  }
  if (e.kind === 'delivered') await first('delivered_at')
  if (e.kind === 'opened' || e.kind === 'clicked') await first('opened_at')
  // Pressing Unsubscribe is not interest in the email.
  if (e.kind === 'clicked' && !isUnsubscribeLink(e.url)) await first('clicked_at')
  const permanent = e.kind === 'bounced' && /permanent|hard/i.test(e.bounceType ?? '')
  if (e.kind === 'bounced') await first('bounced_at')

  // A dead address or a spam complaint: never email them again.
  if (permanent || e.kind === 'complained') {
    const { data: contact } = await db
      .from('contacts')
      .select('email')
      .eq('id', send.contact_id)
      .eq('account_id', send.account_id)
      .maybeSingle()
    const email = (contact as { email?: string | null } | null)?.email?.trim().toLowerCase()
    if (email) {
      const { error: stopError } = await db.from('email_unsubscribes').upsert(
        { account_id: send.account_id, email, source: e.kind === 'complained' ? 'complaint' : 'bounce' },
        { onConflict: 'account_id,email', ignoreDuplicates: true },
      )
      if (stopError) throw stopError
    }
  }
  return true
}
