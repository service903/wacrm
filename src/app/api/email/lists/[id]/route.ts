// ============================================================
// /api/email/lists/[id] (migration 082)
//   GET     the list and its addresses (?q= search, 500 at a time from
//           ?offset=), each marked when it unsubscribed  (any member)
//   PATCH   { name }  (agent+)
//   DELETE  the list and its addresses; campaigns already sent keep
//           their recipients  (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import { CampaignError, unsubscribedOf, uuidOrNull } from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }
const PAGE = 500

export async function GET(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const db = supabaseAdmin()
    const { data: list } = await db.from('email_lists').select('id, name, created_at').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!list) return notFound()

    const url = new URL(request.url)
    const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100).replace(/[%_,()]/g, '')
    const offset = Math.max(0, Number(url.searchParams.get('offset') ?? 0) || 0)
    let q = db
      .from('email_list_members')
      .select('id, email, name, contact_id, created_at', { count: 'exact' })
      .eq('list_id', id)
    if (search) q = q.or(`email.ilike.%${search}%,name.ilike.%${search}%`)
    const { data, count, error } = await q.order('created_at', { ascending: false }).order('id').range(offset, offset + PAGE - 1)
    if (error) throw error
    const members = (data as { id: string; email: string; name: string; contact_id: string | null; created_at: string }[] | null) ?? []
    const unsub = await unsubscribedOf(db, accountId, members.map((m) => m.email))

    return NextResponse.json({
      list,
      members: members.map((m) => ({ ...m, unsubscribed: unsub.has(m.email) })),
      total: count ?? 0,
    })
  })
}

export async function PATCH(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const body = await readJson(request)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) throw new CampaignError('Give the list a name.')
    if (name.length > 100) throw new CampaignError('The name is too long (at most 100 characters).')
    const { data, error } = await supabaseAdmin()
      .from('email_lists')
      .update({ name })
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id, name, created_at')
      .maybeSingle()
    if (error) throw error
    if (!data) return notFound()
    return NextResponse.json({ list: data })
  })
}

export async function DELETE(_request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const { data, error } = await supabaseAdmin()
      .from('email_lists')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!data) return notFound()
    return NextResponse.json({ ok: true })
  })
}
