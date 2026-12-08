// ============================================================
// /api/email/inbound (migration 078)
//   POST  Resend webhook, event "email.received". Public, but every
//         request must carry a valid Svix signature made with
//         RESEND_WEBHOOK_SECRET. Answers 200 for anything it decides
//         not to store, so Resend stops retrying it.
// ============================================================

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { verifyWebhookSignature } from '@/lib/email/resend'
import { storeInboundEmail } from '@/lib/email/store'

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

  let event: { type?: string; data?: Record<string, unknown> }
  try {
    event = JSON.parse(body)
  } catch {
    return NextResponse.json({ error: 'Bad JSON' }, { status: 400 })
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
