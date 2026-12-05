// ============================================================
// /api/invoices/[id] (migration 070)
//   GET                                   open the PDF (any member)
//   PATCH { action: "resend" | "cancel" | "mark_paid", method? } (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { ensurePdf, INVOICE_COLUMNS, sendInvoice, type InvoiceRow } from '@/lib/invoices/issue'
import { syncLater } from '@/lib/integrations/document-sync'
import { privateFileUrl } from '@/lib/storage/private-files'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function load(accountId: string, id: string): Promise<InvoiceRow | null> {
  if (!UUID_RE.test(id)) return null
  const { data } = await supabaseAdmin()
    .from('invoices')
    .select(INVOICE_COLUMNS)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  return (data as InvoiceRow | null) ?? null
}

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    const invoice = await load(accountId, id)
    if (!invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    const withPdf = await ensurePdf(supabaseAdmin(), accountId, invoice)
    return NextResponse.redirect(new URL(privateFileUrl(withPdf.pdf_path!), request.url), {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    let invoice = await load(accountId, id)
    if (!invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    const now = new Date().toISOString()

    if (body.action === 'resend') {
      if (invoice.status === 'cancelled') {
        return NextResponse.json({ error: 'A cancelled invoice is not sent.' }, { status: 400 })
      }
      if (!invoice.conversation_id) {
        return NextResponse.json({ error: 'This invoice has no chat to send it to.' }, { status: 400 })
      }
      invoice = await sendInvoice(db, accountId, invoice, userId)
      if (invoice.send_error) return NextResponse.json({ error: invoice.send_error, invoice }, { status: 400 })
    } else if (body.action === 'cancel') {
      if (invoice.status === 'cancelled') return NextResponse.json({ invoice })
      const { data } = await db
        .from('invoices')
        .update({ status: 'cancelled', cancelled_at: now, updated_at: now })
        .eq('id', invoice.id)
        .select(INVOICE_COLUMNS)
        .single()
      // The PDF now says CANCELLED; the number stays used, as GST requires.
      invoice = await ensurePdf(db, accountId, data as InvoiceRow, true)
    } else if (body.action === 'mark_paid') {
      if (invoice.status !== 'unpaid') {
        return NextResponse.json({ error: 'Only an unpaid invoice can be marked paid.' }, { status: 400 })
      }
      const method = typeof body.method === 'string' && body.method.trim() ? body.method.trim().slice(0, 30) : 'manual'
      const { data } = await db
        .from('invoices')
        .update({ status: 'paid', paid_at: now, payment_method: method, updated_at: now })
        .eq('id', invoice.id)
        .eq('status', 'unpaid')
        .select(INVOICE_COLUMNS)
        .single()
      if (!data) return NextResponse.json({ error: 'Only an unpaid invoice can be marked paid.' }, { status: 400 })
      invoice = await ensurePdf(db, accountId, data as InvoiceRow, true)
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }
    syncLater(db, accountId, { invoiceId: invoice.id })
    return NextResponse.json({ invoice })
  } catch (err) {
    return toErrorResponse(err)
  }
}
