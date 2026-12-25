// ============================================================
// /api/reviews/settings - Google review requests (migration 088)
//   GET  any member: settings, the last 30 days' numbers and the
//        latest requests
//   PUT  admin+
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { normalizeReviewSettings, parseReviewSettings, reviewLinkUrl } from '@/lib/reviews/reviews'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase.from('review_settings').select('*').eq('account_id', accountId).maybeSingle()
    if (error) {
      return NextResponse.json({ error: 'Could not load review requests. Has migration 088 been run in Supabase?' }, { status: 500 })
    }
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const { data: rows } = await supabase
      .from('review_requests')
      // Every column, so this also works before migration 129 adds reminded_at.
      .select('*, contact:contacts(name, phone)')
      .eq('account_id', accountId)
      .gt('created_at', since)
      .order('created_at', { ascending: false })
      .limit(200)
    const list = (rows ?? []) as { status: string; clicked_at: string | null; issue_at: string | null }[]
    return NextResponse.json({
      settings: {
        ...normalizeReviewSettings((data as Record<string, unknown> | null) ?? null),
        remind: (data as { remind?: boolean } | null)?.remind === true,
      },
      stats: {
        sent: list.filter((r) => r.status === 'sent').length,
        clicked: list.filter((r) => r.clicked_at).length,
        issues: list.filter((r) => r.issue_at).length,
        queued: list.filter((r) => r.status === 'queued').length,
      },
      // The link token stays on the server.
      recent: (rows ?? []).slice(0, 15).map((r) => ({ ...(r as Record<string, unknown>), token: undefined })),
      reviewBase: reviewLinkUrl('TOKEN')?.replace(/TOKEN$/, '') ?? null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseReviewSettings(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('review_settings')
      .upsert({ account_id: accountId, ...parsed, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save review requests.' }, { status: 500 })
    let remind = (data as { remind?: boolean }).remind === true
    // Saved on its own: the column is new in migration 129.
    if (typeof body.remind === 'boolean' && body.remind !== remind) {
      const { error: remindError } = await supabaseAdmin().from('review_settings').update({ remind: body.remind }).eq('account_id', accountId)
      if (remindError) {
        return NextResponse.json({ error: 'Saved, except the reminder. Has migration 129 been run in Supabase?' }, { status: 500 })
      }
      remind = body.remind
    }
    return NextResponse.json({ settings: { ...normalizeReviewSettings(data as Record<string, unknown>), remind } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
