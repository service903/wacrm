// ============================================================
// /api/news/[id] - one update (migration 098), admin+
//   GET     the pasted design of an update, for the editor
//   PATCH   edit a draft or scheduled update, or cancel it
//           ({ action: 'cancel' }) before it goes out
//   DELETE  remove it (its read link stops working)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { missingHtmlColumn } from '@/lib/news/news'
import { parseNewsInput } from '@/lib/news/template'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    const { data } = await supabaseAdmin().from('news_posts').select('body_html').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
    return NextResponse.json({ body_html: (data as { body_html: string | null }).body_html })
  } catch (err) {
    return toErrorResponse(err)
  }
}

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
    const { action, body_html, ...v } = parsed.value
    const update = (extra: { body_html?: string | null }) =>
      db
        .from('news_posts')
        .update({ ...v, ...extra, status: action === 'draft' ? 'draft' : 'scheduled', updated_at: new Date().toISOString() })
        .eq('id', id)
        .eq('account_id', accountId)
        .in('status', ['draft', 'scheduled'])
        .select('id')
        .maybeSingle()
    let { data, error } = await update({ body_html })
    if (missingHtmlColumn(error)) {
      if (body_html) return NextResponse.json({ error: 'Designed pages need migration 134 to be run in Supabase.' }, { status: 500 })
      ;({ data, error } = await update({}))
    }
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
