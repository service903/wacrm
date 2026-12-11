// /api/checklists/[id] - change or delete a reusable list (admin+).
// Lists already added to deals keep their own copy.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { parseChecklist } from '@/lib/documents/checklists'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const parsed = parseChecklist((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('document_checklists')
      .update({ name: parsed.name, items: parsed.items, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id, name, items, updated_at')
      .maybeSingle()
    if (error) return NextResponse.json({ error: 'Could not save the checklist.' }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ checklist: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const { error } = await supabaseAdmin().from('document_checklists').delete().eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not delete the checklist.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
