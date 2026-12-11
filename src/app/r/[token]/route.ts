// /r/<token>  PUBLIC: counts a click on a Google review request
// (migration 088), then opens the business's Google review page.

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { REVIEW_TOKEN_RE } from '@/lib/reviews/reviews'

export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const limit = checkRateLimit(`review-link:${getClientIp(request)}`, { limit: 60, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const home = new URL('/', request.url)
  if (!REVIEW_TOKEN_RE.test(token)) return NextResponse.redirect(home)
  const db = supabaseAdmin()
  const { data } = await db.from('review_requests').select('id, account_id, clicked_at').eq('token', token).maybeSingle()
  const req = data as { id: string; account_id: string; clicked_at: string | null } | null
  if (!req) return NextResponse.redirect(home)
  const { data: s } = await db.from('review_settings').select('review_url').eq('account_id', req.account_id).maybeSingle()
  const url = (s as { review_url?: string | null } | null)?.review_url
  if (!url) return NextResponse.redirect(home)
  if (!req.clicked_at) await db.from('review_requests').update({ clicked_at: new Date().toISOString() }).eq('id', req.id)
  return NextResponse.redirect(url, { headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}
