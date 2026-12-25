// ============================================================
// /api/email/inbound (migration 078)
//   POST  Resend webhook. Public, but every request must carry a
//         valid Svix signature made with RESEND_WEBHOOK_SECRET.
//         - email.received: a reply or new email for a CRM mailbox
//         - email.delivered / opened / clicked / bounced / complained:
//           campaign tracking (migration 084)
//         Answers 200 for anything it decides not to store, so Resend
//         stops retrying it.
// ============================================================

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { verifyWebhookSignature } from '@/lib/email/resend'
import { storeInboundEmail } from '@/lib/email/store'
import { recordJourneyEmailEvent } from '@/lib/journeys/events'
import { isTrackingEventType, parseTrackingEvent, recordTrackingEvent } from '@/lib/email/tracking'

export const maxDuration = 60

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'Not configured' }, { status: 503 })

  const body = await request.text()
  const ok = verifyWebhookSignature({
    secret,
    id: request.headers.get('svix-id'),
    timestamp: request.headers.get('svix-timestamp'),
    signature: request.headers.get('svix-signature'),
    body,
  })
  if (!ok) return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })

  let event: { type?: string; created_at?: string; data?: Record<string, unknown> }
  try {
    event = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
  }
  if (isTrackingEventType(event.type)) {
    const tracked = parseTrackingEvent(event)
    if (!tracked) return NextResponse.json({ ignored: true })
    try {
      const campaignId = await recordTrackingEvent(supabaseAdmin(), tracked)
      // Emails sent by a campaign's messages (migration 123).
      if (!campaignId && (await recordJourneyEmailEvent(supabaseAdmin(), tracked))) {
        return NextResponse.json({ tracked: true })
      }
      // A fresh event for an email we don't know yet may have overtaken
      // the save of that email's Resend id after a batch send: ask
      // Resend to send it again shortly. Older unknown ones are other
      // mail (invoices, replies) and are simply let go.
      const age = tracked.at ? Date.now() - new Date(tracked.at).getTime() : Infinity
      if (!campaignId && age < 2 * 60_000) {
        return NextResponse.json({ retry: true }, { status: 503 })
      }
      return NextResponse.json({ tracked: Boolean(campaignId) })
    } catch (err) {
      console.error('[email tracking] failed:', err)
      return NextResponse.json({ error: 'Could not record the event' }, { status: 500 })
    }
  }

  if (event.type !== 'email.received' || !event.data) return NextResponse.json({ ignored: true })

  const d = event.data
  const emailId = typeof d.email_id === 'string' ? d.email_id : null
  if (!emailId) return NextResponse.json({ ignored: true })
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : [])

  try {
    const result = await storeInboundEmail(supabaseAdmin(), {
      email_id: emailId,
      to: list(d.to),
      cc: list(d.cc),
      received_for: list(d.received_for),
    })
    return NextResponse.json(result)
  } catch (err) {
    // A 500 makes Resend retry later, which is what we want for a
    // passing failure (database or Resend API hiccup).
    console.error('[email inbound] failed:', err)
    // The reason shows in Resend's webhook log, which only the account
    // owner sees; it never carries secrets.
    const reason = err instanceof Error ? err.message.slice(0, 300) : 'unknown error'
    return NextResponse.json({ error: 'Could not store the email', reason }, { status: 500 })
  }
}
