// /api/school/fees/[id] - edit or delete a fee plan (admin+, migration 105).
// PUT: the whole plan. POST { action: "bill_now", term_id }: bill a term
// today instead of on its date. DELETE: the plan (invoices stay).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { indiaDate } from '@/lib/invoices/gst'
import { parseFeePlan } from '@/lib/school/fee-plan'
import { savePlan } from '@/lib/school/fees'

type Ctx = { params: Promise<{ id: string }> }

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const input = parseFeePlan(await request.json().catch(() => ({})))
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const res = await savePlan(supabaseAdmin(), accountId, input, id)
    if ('error' in res) return NextResponse.json({ error: res.error }, { status: res.error === 'Not found' ? 404 : 500 })
    return NextResponse.json(res)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (b.action !== 'bill_now' || typeof b.term_id !== 'string') return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: term } = await db.from('fee_terms').select('id, issue_on, due_on').eq('id', b.term_id).eq('plan_id', id).eq('account_id', accountId).maybeSingle()
    const t = term as { id: string; issue_on: string; due_on: string } | null
    if (!t) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const today = indiaDate()
    // Billing again picks up students added since; nobody is billed twice.
    const { error } = await db
      .from('fee_terms')
      .update({ issue_on: t.issue_on > today ? today : t.issue_on, due_on: t.due_on < today ? today : t.due_on, done_at: null, last_error: null })
      .eq('id', t.id)
    if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const { error } = await supabaseAdmin().from('fee_plans').delete().eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not delete.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
