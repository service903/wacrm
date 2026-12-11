// ============================================================
// /api/deals/[id]/checklists - documents on one deal (migration 087)
//   GET   the deal's lists and items, with the upload page link
//   POST  { checklist_id } copies a saved list onto the deal, or
//         { name, items } adds a one-off list
// Any team member who can see the deal.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { addChecklistToDeal, cleanItems, cleanLabel, loadDealChecklists, uploadPageUrl } from '@/lib/documents/checklists'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { id } = await params
    const { data: deal } = await supabase.from('deals').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!deal) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const lists = await loadDealChecklists(supabaseAdmin(), accountId, id)
    return NextResponse.json({
      checklists: lists.map(({ upload_token, ...l }) => ({ ...l, upload_url: uploadPageUrl(upload_token) })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { id } = await params
    const { data: deal } = await supabase.from('deals').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!deal) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()

    let list: { name: string; items: { label: string; required: boolean }[] } | null = null
    if (typeof body.checklist_id === 'string') {
      const { data } = await db
        .from('document_checklists')
        .select('name, items')
        .eq('id', body.checklist_id)
        .eq('account_id', accountId)
        .maybeSingle()
      const items = cleanItems((data as { items?: unknown } | null)?.items)
      if (data && items) list = { name: (data as { name: string }).name, items }
    } else {
      const name = cleanLabel(body.name)
      const items = cleanItems(body.items)
      if (name && items) list = { name, items }
    }
    if (!list) return NextResponse.json({ error: 'Choose a checklist, or give a name and at least one document.' }, { status: 400 })

    const { count } = await db.from('deal_checklists').select('id', { count: 'exact', head: true }).eq('deal_id', id)
    if ((count ?? 0) >= 10) return NextResponse.json({ error: 'A deal can have up to 10 checklists.' }, { status: 400 })
    await addChecklistToDeal(db, accountId, id, list)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
