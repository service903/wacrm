// ============================================================
// /api/quotations/[id] (migration 071)
//   GET                                          open the PDF (any member)
//   PATCH { action: "send" | "cancel" | "decline" | "invoice" }   (agent+)
//     send: askPayment also sends a WhatsApp payment request for the total
//     invoice: makes an unpaid invoice from it (for bank transfers)
//   PATCH { action: "edit", customer, placeOfSupply, lines, notes, validDays }
//            open quotations only; same number, never sent from here (agent+)
//   DELETE   removes a quotation that has no invoice, and its PDF (agent+).
//            Quotations are not GST documents, so gaps in their numbers
//            are fine; numbers are never reused.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { syncDeletedQuotationLater, syncLater } from '@/lib/integrations/document-sync'
import { InvoiceError, loadInvoiceSettings, sendInvoice } from '@/lib/invoices/issue'
import { parseManualInvoice } from '@/lib/invoices/manual'
import {
  editQuotation,
  ensureQuotePdf,
  invoiceFromQuote,
  QUOTE_COLUMNS,
  sendQuotation,
  type QuotationRow,
} from '@/lib/quotations/quotes'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import { delivered, deliveryError } from '@/lib/documents/deliver'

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
      // Sent from a chat's "Send quotation": that chat becomes the quotation's.
      const target = typeof body.conversationId === 'string' ? body.conversationId : ''
      if (target && UUID_RE.test(target) && target !== quote.conversation_id) {
        const { data: conv } = await db
          .from('conversations')
          .select('id, contact_id')
          .eq('id', target)
          .eq('account_id', accountId)
          .maybeSingle()
        if (!conv) return NextResponse.json({ error: 'Chat not found.' }, { status: 404 })
        const c = conv as { id: string; contact_id: string | null }
        const chat = { conversation_id: c.id, contact_id: c.contact_id ?? quote.contact_id, updated_at: now }
        const { data: moved, error } = await db.from('quotations').update(chat).eq('id', quote.id).select(QUOTE_COLUMNS).single()
        if (error || !moved) return NextResponse.json({ error: 'Could not use this chat for the quotation.' }, { status: 500 })
        quote = moved as QuotationRow
        // An unsigned signing link moves too, so the signed copy comes back to this chat.
        await db.from('signature_requests').update(chat).eq('quotation_id', quote.id).eq('status', 'pending')
      }
      quote = await sendQuotation(db, accountId, quote, userId, {
        ...(body.whatsapp === false ? { whatsapp: false } : {}),
        askPayment: body.askPayment === true,
      })
      if (quote.delivery && !delivered(quote.delivery)) {
        return NextResponse.json({ error: deliveryError(quote.delivery), quotation: quote }, { status: 400 })
      }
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
    } else if (body.action === 'edit') {
      const parsed = parseManualInvoice(body)
      if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
      const validDays = typeof body.validDays === 'number' && Number.isInteger(body.validDays) ? body.validDays : null
      if (validDays !== null && (validDays < 1 || validDays > 365)) {
        return NextResponse.json({ error: 'Valid days must be from 1 to 365.' }, { status: 400 })
      }
      const settings = await loadInvoiceSettings(db, accountId)
      if (!settings) {
        return NextResponse.json({ error: 'Fill in your business details in Settings, Invoices first.' }, { status: 400 })
      }
      const p = parsed.invoice
      quote = await editQuotation(db, accountId, settings, quote, {
        customer: p.customer,
        placeOfSupply: p.placeOfSupply,
        exportType: p.exportType,
        lines: p.lines,
        notes: p.notes,
        validDays,
      })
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
      if (body.send === true) invoice = await sendInvoice(db, accountId, invoice, userId, { whatsapp: Boolean(invoice.conversation_id) })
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

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const db = supabaseAdmin()
    const quote = await load(accountId, id)
    if (!quote) return NextResponse.json({ error: 'Quotation not found.' }, { status: 404 })
    if (quote.invoice_id) {
      return NextResponse.json(
        { error: 'This quotation has an invoice, so it is kept for your records.' },
        { status: 400 },
      )
    }
    const { error } = await db
      .from('quotations')
      .delete()
      .eq('id', quote.id)
      .eq('account_id', accountId)
      .is('invoice_id', null)
    if (error) return NextResponse.json({ error: 'Could not delete the quotation.' }, { status: 500 })
    if (quote.pdf_path) {
      const { error: rmError } = await db.storage.from(PRIVATE_FILES_BUCKET).remove([quote.pdf_path])
      if (rmError) console.warn('[quotations] PDF remove failed:', rmError.message)
    }
    syncDeletedQuotationLater(db, accountId, quote)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
