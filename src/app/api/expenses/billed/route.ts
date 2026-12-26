// /api/expenses/billed
//   POST { ids, invoiceId }   (agent+)  marks expenses as put on an invoice

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const UUID_RE = /^[0-9a-f-]{36}$/i

export async function POST(request: Request) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as { ids?: unknown; invoiceId?: unknown }
    const ids = (Array.isArray(body.ids) ? body.ids : []).filter((v): v is string => typeof v === 'string' && UUID_RE.test(v)).slice(0, 50)
    const invoiceId = typeof body.invoiceId === 'string' && UUID_RE.test(body.invoiceId) ? body.invoiceId : null
    if (!ids.length || !invoiceId) return NextResponse.json({ error: 'Nothing to mark.' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: inv } = await db.from('invoices').select('id').eq('id', invoiceId).eq('account_id', accountId).maybeSingle()
    if (!inv) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    let q = db.from('expenses').update({ invoice_id: invoiceId, updated_at: new Date().toISOString() }).eq('account_id', accountId).in('id', ids)
    if (!hasMinRole(role, 'admin')) q = q.eq('created_by', userId)
    const { error } = await q
    if (error) return NextResponse.json({ error: 'Could not mark the expenses.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
