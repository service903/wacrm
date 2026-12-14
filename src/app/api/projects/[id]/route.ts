// /api/projects/[id] - one construction project (migration 107).
// GET: the project, stages, updates and stage bills. PUT: the whole
// project (agent+). DELETE: the project (admin+; its invoices stay).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseProject } from '@/lib/projects/plan'
import { loadProject, saveProject } from '@/lib/projects/projects'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const db = supabaseAdmin()
    const loaded = await loadProject(db, accountId, id)
    if (!loaded) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data: updates } = await db.from('project_updates').select('*').eq('project_id', id).order('created_at', { ascending: false }).limit(100)
    const invoiceIds = loaded.stages.map((s) => s.invoice_id).filter(Boolean) as string[]
    const { data: inv } = invoiceIds.length
      ? await db.from('invoices').select('id, number, status, total, due_date, sent_at, send_error').in('id', invoiceIds)
      : { data: [] }
    const { data: contact } = loaded.project.contact_id
      ? await db.from('contacts').select('id, name, phone').eq('id', loaded.project.contact_id).maybeSingle()
      : { data: null }
    return NextResponse.json({
      ...loaded,
      updates: updates ?? [],
      invoices: Object.fromEntries(((inv ?? []) as { id: string }[]).map((i) => [i.id, i])),
      contact,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    const input = parseProject(await request.json().catch(() => ({})))
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const res = await saveProject(supabaseAdmin(), accountId, userId, input, id)
    if ('error' in res) return NextResponse.json({ error: res.error }, { status: res.error === 'Not found' ? 404 : 400 })
    return NextResponse.json(res)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const { error } = await supabaseAdmin().from('projects').delete().eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not delete.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
