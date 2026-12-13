// /api/school/fees - fee schedules (migration 105).
// GET: plans with their terms and how many students each term billed.
// POST: a new plan (admin+).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { parseFeePlan } from '@/lib/school/fee-plan'
import { planStudents, savePlan, type FeePlanRow } from '@/lib/school/fees'

export async function GET() {
  try {
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()
    const { data, error } = await db.from('fee_plans').select('*').eq('account_id', accountId).order('created_at')
    if (error) return NextResponse.json({ error: 'Could not load fees. Has migration 105 been run in Supabase?' }, { status: 500 })
    const plans = (data ?? []) as FeePlanRow[]
    const { data: t } = plans.length
      ? await db.from('fee_terms').select('*').in('plan_id', plans.map((p) => p.id)).order('position')
      : { data: [] }
    const terms = (t ?? []) as { id: string; plan_id: string }[]
    const billed: Record<string, { invoices: number; notices: number; skipped: number }> = {}
    if (terms.length) {
      const { data: rows } = await db.from('fee_invoices').select('term_id, invoice_id, notice_status').in('term_id', terms.map((x) => x.id)).limit(50000)
      for (const r of (rows ?? []) as { term_id: string; invoice_id: string | null; notice_status: string | null }[]) {
        const b = (billed[r.term_id] ??= { invoices: 0, notices: 0, skipped: 0 })
        if (r.invoice_id) b.invoices++
        else b.skipped++
        if (r.notice_status === 'sent') b.notices++
      }
    }
    const students: Record<string, { total: number; noParent: number }> = {}
    for (const p of plans) {
      const list = await planStudents(db, p)
      students[p.id] = { total: list.length, noParent: list.filter((s) => !s.contact_id).length }
    }
    const { data: inv } = await db.from('invoice_settings').select('account_id').eq('account_id', accountId).maybeSingle()
    return NextResponse.json({ plans, terms, billed, students, invoicesReady: Boolean(inv) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const input = parseFeePlan(await request.json().catch(() => ({})))
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 })
    const res = await savePlan(supabaseAdmin(), accountId, input, null)
    if ('error' in res) return NextResponse.json({ error: res.error }, { status: 500 })
    return NextResponse.json(res)
  } catch (err) {
    return toErrorResponse(err)
  }
}
