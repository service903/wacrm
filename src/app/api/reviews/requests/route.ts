// ============================================================
// /api/reviews/requests - the Reviews page list (migration 088).
//   GET ?show=all|issue|clicked|failed|waiting  any member
//   The last 365 days, newest first, at most 500.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

const SHOWS = ['all', 'issue', 'clicked', 'failed', 'waiting'] as const

export async function GET(req: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const raw = new URL(req.url).searchParams.get('show') ?? 'all'
    const show = (SHOWS as readonly string[]).includes(raw) ? raw : 'all'
    const since = new Date(Date.now() - 365 * 86_400_000).toISOString()
    let q = supabase
      .from('review_requests')
      .select('id, status, due_at, sent_at, clicked_at, issue_at, error, created_at, invoice_id, contact:contacts(id, name, phone)')
      .eq('account_id', accountId)
      .gt('created_at', since)
    if (show === 'issue') q = q.not('issue_at', 'is', null)
    else if (show === 'clicked') q = q.not('clicked_at', 'is', null)
    else if (show === 'failed') q = q.in('status', ['failed', 'skipped'])
    else if (show === 'waiting') q = q.eq('status', 'queued')
    const { data, error } = await q.order(show === 'issue' ? 'issue_at' : 'created_at', { ascending: false }).limit(500)
    if (error) return NextResponse.json({ error: 'Could not load review requests. Has migration 088 been run in Supabase?' }, { status: 500 })
    return NextResponse.json({ requests: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}
