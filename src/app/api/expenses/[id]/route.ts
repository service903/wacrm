// /api/expenses/[id]
//   PATCH  { action: 'approve' | 'reject' | 'repaid' }   admin+
//   PATCH  the expense fields                             own entry, or admin
//   DELETE                                                own entry, or admin

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { mayChange, nextClaimStatus, parseExpense, type ClaimAction, type Expense } from '@/lib/expenses/expenses'
import { ownLinks } from '@/lib/expenses/links'
import { tellAboutClaim } from '@/lib/expenses/notify'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { formatAmount } from '@/lib/invoices/gst'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

type Params = { params: Promise<{ id: string }> }
const UUID_RE = /^[0-9a-f-]{36}$/i
const notFound = () => NextResponse.json({ error: 'Expense not found.' }, { status: 404 })

async function load(accountId: string, id: string): Promise<Expense | null> {
  if (!UUID_RE.test(id)) return null
  const { data } = await supabaseAdmin().from('expenses').select('*').eq('id', id).eq('account_id', accountId).maybeSingle()
  return data as Expense | null
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const isAdmin = hasMinRole(role, 'admin')
    const expense = await load(accountId, (await params).id)
    if (!expense) return notFound()
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    const now = new Date().toISOString()

    const action = body.action as ClaimAction | undefined
    if (action) {
      if (!isAdmin) return NextResponse.json({ error: 'Only an owner or admin can decide a claim.' }, { status: 403 })
      const next = ['approve', 'reject', 'repaid'].includes(action) ? nextClaimStatus(expense.claim_status, action) : null
      if (!next) return NextResponse.json({ error: 'This claim cannot be changed that way.' }, { status: 409 })
      const patch = next === 'repaid' ? { repaid_at: now } : { decided_by: userId, decided_at: now }
      const { data } = await db
        .from('expenses')
        .update({ claim_status: next, ...patch, updated_at: now })
        .eq('id', expense.id)
        // Two people pressing at once: only the first counts.
        .eq('claim_status', expense.claim_status)
        .select('id')
        .maybeSingle()
      if (!data) return NextResponse.json({ error: 'Someone else changed it. Refresh and try again.' }, { status: 409 })
      if (expense.created_by && expense.created_by !== userId) {
        const word = next === 'repaid' ? 'paid back' : next
        await tellAboutClaim(db, accountId, [expense.created_by], `Your expense claim is ${word}`, `${expense.description}: Rs. ${formatAmount(expense.amount)}`)
      }
      return NextResponse.json({ ok: true })
    }

    if (!mayChange(expense, userId, isAdmin)) return NextResponse.json({ error: 'This entry can no longer be changed.' }, { status: 403 })
    const parsed = parseExpense(body, accountId)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const input = parsed.expense
    if (!(await ownLinks(db, accountId, input))) return NextResponse.json({ error: 'Choose the customer or project again.' }, { status: 400 })
    // A changed claim needs a fresh decision; a repaid one stays repaid.
    const claim =
      input.paid_by !== 'staff' ? null : expense.claim_status === 'repaid' ? 'repaid' : !isAdmin || !expense.claim_status ? 'submitted' : expense.claim_status
    const { error } = await db.from('expenses').update({ ...input, claim_status: claim, updated_at: now }).eq('id', expense.id)
    if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  try {
    const { accountId, userId, role } = await requireRole('agent')
    const expense = await load(accountId, (await params).id)
    if (!expense) return notFound()
    if (!mayChange(expense, userId, hasMinRole(role, 'admin'))) return NextResponse.json({ error: 'This entry can no longer be deleted.' }, { status: 403 })
    const db = supabaseAdmin()
    const { error } = await db.from('expenses').delete().eq('id', expense.id)
    if (error) return NextResponse.json({ error: 'Could not delete.' }, { status: 500 })
    if (expense.receipt_path) await db.storage.from(PRIVATE_FILES_BUCKET).remove([expense.receipt_path])
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
