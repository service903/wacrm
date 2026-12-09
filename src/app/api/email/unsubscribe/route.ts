// ============================================================
// /api/email/unsubscribe (migration 082) - PUBLIC, no login
//   POST ?t=<token>            one-click unsubscribe from Gmail/Yahoo
//                              (List-Unsubscribe-Post, RFC 8058)
//   POST { token }             the button on /unsubscribe/<token>
//   The token is signed (see unsubscribeToken), so only someone holding
//   the email can use it. Always answers 200 for a valid token, even
//   when the address was already unsubscribed.
// ============================================================

import { NextResponse } from 'next/server'

import { recipientForToken, unsubscribe } from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

export async function POST(request: Request) {
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  const limit = checkRateLimit(`unsubscribe:${ip}`, { limit: 30, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)

  const fromQuery = new URL(request.url).searchParams.get('t')
  let token = fromQuery ?? ''
  let source: 'link' | 'one_click' = 'one_click'
  if (!fromQuery) {
    const body = (await request.json().catch(() => ({}))) as { token?: unknown }
    token = typeof body.token === 'string' ? body.token : ''
    source = 'link'
  }
  if (!token || token.length > 200) return NextResponse.json({ error: 'Invalid link' }, { status: 400 })

  try {
    const db = supabaseAdmin()
    const recipient = await recipientForToken(db, token)
    if (!recipient) return NextResponse.json({ error: 'Invalid link' }, { status: 400 })
    await unsubscribe(db, { account_id: recipient.account_id, email: recipient.email, campaign_id: recipient.campaign_id }, source)
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[unsubscribe] failed:', err)
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 })
  }
}
