// ============================================================
// /api/news/[id] - one update (migration 098), admin+
//   PATCH   edit a draft or scheduled update, or cancel it
//           ({ action: 'cancel' }) before it goes out
//   DELETE  remove it (its read link stops working)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseNewsInput } from '@/lib/news/template'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    const db = supabaseAdmin()
    const { data: row } = await db.from('news_posts').select('status').eq('id', id).eq('account_id', accountId).maybeSingle()
    const status = (row as { status?: string } | null)?.status
    if (!status) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    if (status !== 'draft' && status !== 'scheduled') {
      return NextResponse.json({ error: 'This update has already gone out, so it cannot be changed.' }, { status: 409 })
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (body.action === 'cancel') {
      await db.from('news_posts').update({ status: 'draft', scheduled_at: null, updated_at: new Date().toISOString() }).eq('id', id)
      return NextResponse.json({ ok: true })
    }
    const parsed = parseNewsInput(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { action, ...v } = parsed.value
    const { data, error } = await db
      .from('news_posts')
      .update({ ...v, status: action === 'draft' ? 'draft' : 'scheduled', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .in('status', ['draft', 'scheduled'])
      .select('*')
      .maybeSingle()
    if (error || !data) return NextResponse.json({ error: 'Could not save the update.' }, { status: 500 })
    return NextResponse.json({ post: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    const { data: row } = await supabaseAdmin().from('news_posts').select('status').eq('id', id).eq('account_id', accountId).maybeSingle()
    if ((row as { status?: string } | null)?.status === 'sending') {
      return NextResponse.json({ error: 'This update is being sent right now. Try again in a few minutes.' }, { status: 409 })
    }
    await supabaseAdmin().from('news_posts').delete().eq('id', id).eq('account_id', accountId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
