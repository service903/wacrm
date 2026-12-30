// ============================================================
// /api/news - news and updates (migration 098)
//   GET   any member: the latest updates with their send counts
//   POST  admin+: save a draft, schedule it, or send it now
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { loadReminderRecipients } from '@/lib/compliance/reminders'
import { missingHtmlColumn, NEWS_COLUMNS, newNewsToken, newsReadUrl, type NewsPostRow } from '@/lib/news/news'
import { parseNewsInput } from '@/lib/news/template'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const list = (columns: string) =>
      supabase.from('news_posts').select(columns).eq('account_id', accountId).order('created_at', { ascending: false }).limit(50)
    let { data, error } = await list(`${NEWS_COLUMNS}, has_html`)
    if (missingHtmlColumn(error)) ({ data, error } = await list(NEWS_COLUMNS))
    if (error) {
      return NextResponse.json(
        { error: 'Could not load updates. Has migration 098 been run in Supabase?' },
        { status: 500 },
      )
    }
    const posts = await Promise.all(
      ((data ?? []) as unknown as (NewsPostRow & { has_html?: boolean })[]).map(async (p) => ({
        ...p,
        read_url: newsReadUrl(p.token),
        recipients:
          p.status === 'draft' || p.status === 'scheduled'
            ? (await loadReminderRecipients(supabase, accountId, p.tag_ids)).length
            : null,
      })),
    )
    return NextResponse.json({ posts })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseNewsInput(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { action, body_html, ...v } = parsed.value
    const { data, error } = await supabaseAdmin()
      .from('news_posts')
      .insert({
        account_id: accountId,
        ...v,
        ...(body_html ? { body_html } : {}),
        token: newNewsToken(),
        status: action === 'draft' ? 'draft' : 'scheduled',
        created_by: userId,
      })
      .select('id')
      .single()
    if (error) {
      if (missingHtmlColumn(error)) {
        return NextResponse.json({ error: 'Designed pages need migration 134 to be run in Supabase.' }, { status: 500 })
      }
      console.error('[news] saving an update failed:', error)
      return NextResponse.json({ error: 'Could not save the update.' }, { status: 500 })
    }
    return NextResponse.json({ post: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
