// ============================================================
// /api/quotations/[id] (migration 071)
//   GET                                          open the PDF (any member)
//   PATCH { action: "send" | "cancel" | "decline" | "invoice" }   (agent+)
//     invoice: makes an unpaid invoice from it (for bank transfers)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { syncLater } from '@/lib/integrations/document-sync'
import { InvoiceError, loadInvoiceSettings, sendInvoice } from '@/lib/invoices/issue'
import {
  ensureQuotePdf,
  invoiceFromQuote,
  QUOTE_COLUMNS,
  sendQuotation,
  type QuotationRow,
} from '@/lib/quotations/quotes'
import { privateFileUrl } from '@/lib/storage/private-files'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function load(accountId: string, id: string): Promise<QuotationRow | null> {
  if (!UUID_RE.test(id)) return null
  const { data } = await supabaseAdmin()
    .from('quotations')
    .select(QUOTE_COLUMNS)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  return (data as QuotationRow | null) ?? null
}

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    const quote = await load(accountId, id)
    if (!quote) return NextResponse.json({ error: 'Quotation not found.' }, { status: 404 })
    const withPdf = await ensureQuotePdf(supabaseAdmin(), accountId, quote)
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
    let quote = await load(accountId, id)
    if (!quote) return NextResponse.json({ error: 'Quotation not found.' }, { status: 404 })
    const now = new Date().toISOString()

    if (body.action === 'send') {
      quote = await sendQuotation(db, accountId, quote, userId)
      if (quote.send_error) return NextResponse.json({ error: quote.send_error, quotation: quote }, { status: 400 })
    } else if (body.action === 'cancel' || body.action === 'decline') {
      if (quote.status === 'cancelled' || quote.status === 'declined') return NextResponse.json({ quotation: quote })
      if (quote.invoice_id) {
        return NextResponse.json({ error: 'This quotation already has an invoice.' }, { status: 400 })
      }
      const status = body.action === 'cancel' ? 'cancelled' : 'declined'
      const { data } = await db
        .from('quotations')
        .update({ status, cancelled_at: status === 'cancelled' ? now : null, updated_at: now })
        .eq('id', quote.id)
        .select(QUOTE_COLUMNS)
        .single()
      quote = await ensureQuotePdf(db, accountId, data as QuotationRow, status === 'cancelled')
    } else if (body.action === 'invoice') {
      if (quote.invoice_id) return NextResponse.json({ error: 'This quotation already has an invoice.' }, { status: 400 })
      if (quote.status === 'cancelled' || quote.status === 'declined') {
        return NextResponse.json({ error: 'A cancelled or declined quotation cannot be invoiced.' }, { status: 400 })
      }
      const settings = await loadInvoiceSettings(db, accountId)
      if (!settings) {
        return NextResponse.json({ error: 'Fill in your business details in Settings, Invoices first.' }, { status: 400 })
      }
      let invoice = await invoiceFromQuote(db, accountId, settings, quote, { paid: null, createdBy: userId })
      if (body.send === true && invoice.conversation_id) invoice = await sendInvoice(db, accountId, invoice, userId)
      const { data } = await db
        .from('quotations')
        .update({ status: 'accepted', accepted_at: quote.accepted_at ?? now, updated_at: now })
        .eq('id', quote.id)
        .select(QUOTE_COLUMNS)
        .single()
      syncLater(db, accountId, { invoiceId: invoice.id, quoteId: quote.id })
      return NextResponse.json({ quotation: data, invoice })
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }
    syncLater(db, accountId, { quoteId: quote.id })
    return NextResponse.json({ quotation: quote })
  } catch (err) {
    if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
