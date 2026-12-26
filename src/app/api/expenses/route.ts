// /api/expenses (migration 131)
//   GET ?month=YYYY-MM[&format=csv]   agents see their own, admins all
//                                     entries plus the money in and out
//   POST                              a new expense (agent+)

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { byCategory, expensesCsv, monthlyFigures, monthRange, monthsUpTo, parseExpense, type Expense } from '@/lib/expenses/expenses'
import { ownLinks } from '@/lib/expenses/links'
import { adminIds, tellAboutClaim } from '@/lib/expenses/notify'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { formatAmount, indiaDate } from '@/lib/invoices/gst'

const MISSING = 'Could not load expenses. Has migration 131 been run in Supabase?'

export async function GET(request: Request) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const isAdmin = hasMinRole(role, 'admin')
    const url = new URL(request.url)
    const asked = url.searchParams.get('month') ?? ''
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : indiaDate().slice(0, 7)
    const db = supabaseAdmin()
    const { from, before } = monthRange(month)
    const mine = () => {
      const q = db.from('expenses').select('*').eq('account_id', accountId)
      return isAdmin ? q : q.eq('created_by', userId)
    }
    const [list, open, billable] = await Promise.all([
      mine().gte('expense_date', from).lt('expense_date', before).order('expense_date', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
      // Claims still to decide or repay, whatever their month.
      mine().in('claim_status', ['submitted', 'approved']).order('expense_date').limit(500),
      // Still to be charged to a customer, whatever their month.
      mine().eq('billable', true).order('expense_date', { ascending: false }).limit(500),
    ])
    if (list.error || open.error || billable.error) return NextResponse.json({ error: MISSING }, { status: 500 })
    const rows = (list.data ?? []) as Expense[]
    const claims = (open.data ?? []) as Expense[]
    const chargeable = ((billable.data ?? []) as Expense[]).filter((e) => e.claim_status !== 'rejected')
    const all = [...rows, ...claims, ...chargeable]
    const ids = (pick: (e: Expense) => string | null) => [...new Set(all.map(pick).filter(Boolean))] as string[]
    const none = Promise.resolve({ data: [] as Record<string, unknown>[] })
    const contactIds = ids((e) => e.contact_id)
    const invoiceIds = ids((e) => e.invoice_id)
    const [contacts, projects, people, invoices] = await Promise.all([
      contactIds.length ? db.from('contacts').select('id, name, phone').eq('account_id', accountId).in('id', contactIds) : none,
      db.from('projects').select('id, name, contact_id').eq('account_id', accountId).order('created_at', { ascending: false }).limit(300),
      db.from('profiles').select('user_id, full_name, email').eq('account_id', accountId),
      invoiceIds.length ? db.from('invoices').select('id, number, status').eq('account_id', accountId).in('id', invoiceIds) : none,
    ])
    const contactMap = Object.fromEntries(((contacts.data ?? []) as { id: string; name: string | null; phone: string | null }[]).map((c) => [c.id, c.name || c.phone || '']))
    const phoneMap = Object.fromEntries(((contacts.data ?? []) as { id: string; phone: string | null }[]).map((c) => [c.id, c.phone]))
    const projectList = (projects.data ?? []) as { id: string; name: string; contact_id: string | null }[]
    const personMap = Object.fromEntries(((people.data ?? []) as { user_id: string; full_name: string | null; email: string | null }[]).map((p) => [p.user_id, p.full_name || p.email || '']))
    const invoiceMap = Object.fromEntries(((invoices.data ?? []) as { id: string; number: string; status: string }[]).map((i) => [i.id, i]))
    // A cancelled invoice no longer covers the expense.
    const live = (e: Expense) => (e.invoice_id && invoiceMap[e.invoice_id]?.status === 'cancelled' ? { ...e, invoice_id: null } : e)

    if (url.searchParams.get('format') === 'csv') {
      const csv = expensesCsv(
        rows.map(live).map((e) => ({
          ...e,
          customer: e.contact_id ? contactMap[e.contact_id] : '',
          project: projectList.find((p) => p.id === e.project_id)?.name ?? '',
          person: e.created_by ? personMap[e.created_by] : '',
        })),
      )
      return new NextResponse(csv, {
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="expenses-${month}.csv"` },
      })
    }

    let report = null
    if (isAdmin) {
      const months = monthsUpTo(month, 6)
      const start = monthRange(months[0]).from
      const [spent, paid] = await Promise.all([
        db.from('expenses').select('amount, expense_date, claim_status').eq('account_id', accountId).gte('expense_date', start).lt('expense_date', before).limit(10000),
        db.from('invoices').select('total, paid_at').eq('account_id', accountId).eq('status', 'paid').gte('paid_at', `${start}T00:00:00+05:30`).lt('paid_at', `${before}T00:00:00+05:30`).limit(10000),
      ])
      report = {
        categories: byCategory(rows),
        months: monthlyFigures(months, (paid.data ?? []) as { total: number; paid_at: string | null }[], (spent.data ?? []) as Expense[]),
      }
    }
    return NextResponse.json({
      month,
      isAdmin,
      userId,
      expenses: rows.map(live),
      claims,
      unbilled: chargeable.map(live).filter((e) => !e.invoice_id),
      phones: phoneMap,
      contacts: contactMap,
      projects: projectList,
      people: personMap,
      invoices: invoiceMap,
      report,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseExpense(body, accountId)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const input = parsed.expense
    const db = supabaseAdmin()
    if (!(await ownLinks(db, accountId, input))) return NextResponse.json({ error: 'Choose the customer or project again.' }, { status: 400 })
    const claim = input.paid_by === 'staff' ? 'submitted' : null
    const { data, error } = await db
      .from('expenses')
      .insert({ ...input, account_id: accountId, created_by: userId, claim_status: claim })
      .select('id')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save. Has migration 131 been run in Supabase?' }, { status: 500 })
    if (claim) await tellAboutClaim(db, accountId, await adminIds(db, accountId, userId), 'Expense claim to approve', `${input.description}: Rs. ${formatAmount(input.amount)}`)
    return NextResponse.json({ id: (data as { id: string }).id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
