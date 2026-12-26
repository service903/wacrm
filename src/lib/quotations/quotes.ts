// ============================================================
// Quotations (migration 071).
//
// A quotation is drawn like an invoice (same PDF, GST maths and seller
// details) and sent in the chat with two buttons:
//   Accept          -> marked accepted, payment request sent at once;
//                      when it is paid the GST invoice uses the
//                      quotation's own lines (see invoices/issue.ts).
//   Ask a question  -> a short reply; the team answers in the inbox.
// With "Customers sign quotations" on (migration 115) the message has one
// "Review and sign" button instead, and only a signature accepts it.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  computeInvoice,
  lineAsInput,
  financialYear,
  formatAmount,
  indiaDate,
  invoiceNumber,
  EXPORT_POS,
  exportTypeFor,
  isPlaceOfSupply,
  isValidGstin,
  type ExportType,
  type InvoiceLine,
  type InvoiceLineInput,
} from '@/lib/invoices/gst'
import {
  defaultPlaceOfSupply,
  InvoiceError,
  issueInvoice,
  loadInvoiceSettings,
  loadLineImages,
  loadPdfBranding,
  sellerSnapshot,
  type InvoiceRow,
  type InvoiceSettings,
} from '@/lib/invoices/issue'
import { renderInvoicePdf, type SellerSnapshot } from '@/lib/invoices/pdf'
import { quoteTermsFor } from '@/lib/quotations/terms'
import { createPaymentRequest, loadPaymentSettings } from '@/lib/payments/create-request'
import { ITEM_NAME_MAX, MAX_AMOUNT_PAISE, MAX_ITEMS, type PaymentItem } from '@/lib/payments/whatsapp-pay'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import type { InteractiveButtonsPayload } from '@/lib/whatsapp/interactive'
import { normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { serviceFromItems } from '@/lib/invoices/service-name'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { QUOTE_REPLY_PREFIX } from './reply-prefix'
import type { Delivery } from '@/lib/documents/deliver'

export const QUOTE_COLUMNS =
  'id, number, fy, seq, quote_date, valid_until, doc_type, status, contact_id, conversation_id, seller, customer_name, customer_phone, customer_gstin, customer_address, customer_country, place_of_supply, export_type, items, taxable, cgst, sgst, igst, total, notes, pdf_path, sent_at, send_error, accepted_at, payment_id, invoice_id, cancelled_at, created_at, email_to, emailed_at, email_error, proforma_number, proforma_date, proforma_sent_at'

export interface QuotationRow {
  id: string
  number: string
  fy: string
  seq: number
  quote_date: string
  valid_until: string
  doc_type: 'tax_invoice' | 'bill_of_supply'
  status: 'open' | 'accepted' | 'declined' | 'cancelled'
  contact_id: string | null
  conversation_id: string | null
  seller: SellerSnapshot
  customer_name: string
  customer_phone: string | null
  customer_gstin: string | null
  customer_address: string
  customer_country: string | null
  place_of_supply: string
  export_type: ExportType | null
  items: InvoiceLine[]
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  notes: string
  pdf_path: string | null
  sent_at: string | null
  send_error: string | null
  accepted_at: string | null
  payment_id: string | null
  invoice_id: string | null
  cancelled_at: string | null
  created_at: string
  /** Email copy (migration 109). */
  email_to?: string | null
  emailed_at?: string | null
  email_error?: string | null
  /** Proforma invoice made from this quotation (migration 127). */
  proforma_number?: string | null
  proforma_date?: string | null
  proforma_sent_at?: string | null
  /** Set by sendQuotation: what happened on each channel. Not stored. */
  delivery?: Delivery
  /** Set by sendQuotation: why the payment request asked for did not go. Not stored. */
  paymentError?: string
}

// ------------------------------------------------------------
// Pure helpers
// ------------------------------------------------------------

export const quoteReplyId = {
  accept: (id: string) => `${QUOTE_REPLY_PREFIX}acc:${id}`,
  ask: (id: string) => `${QUOTE_REPLY_PREFIX}ask:${id}`,
}

export function parseQuoteReplyId(id: string | null | undefined): { action: 'accept' | 'ask'; quoteId: string } | null {
  if (!id) return null
  const m = /^qt:(acc|ask):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(id)
  if (!m) return null
  return { action: m[1] === 'acc' ? 'accept' : 'ask', quoteId: m[2].toLowerCase() }
}

/** YYYY-MM-DD plus whole days. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** An open quotation past its last valid day (dates in India). */
export function isExpired(q: Pick<QuotationRow, 'status' | 'valid_until'>, today = indiaDate()): boolean {
  return q.status === 'open' && q.valid_until < today
}

/** The quotation's lines as invoice inputs, so the invoice matches it exactly. */
export function quoteLinesAsInputs(items: InvoiceLine[]): InvoiceLineInput[] {
  return items.map(lineAsInput)
}

/**
 * What goes in the WhatsApp payment request. WhatsApp allows at most 10
 * lines of up to 60 characters; a longer quotation is sent as one line.
 */
export function paymentItemsForQuote(q: Pick<QuotationRow, 'number' | 'items' | 'total'>): PaymentItem[] {
  const lines = Array.isArray(q.items) ? q.items : []
  const exact = lines.every((l) => l.total % l.quantity === 0)
  if (lines.length > 0 && lines.length <= MAX_ITEMS && exact) {
    return lines.map((l) => ({
      name: l.name.length > ITEM_NAME_MAX ? `${l.name.slice(0, ITEM_NAME_MAX - 1).trimEnd()}…` : l.name,
      amount: l.total / l.quantity,
      quantity: l.quantity,
      gst_rate: l.gstRate,
      hsn_sac: l.hsnSac,
    }))
  }
  return [{ name: `Quotation ${q.number}`.slice(0, ITEM_NAME_MAX), amount: q.total, quantity: 1 }]
}

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split('-')
  return `${d}-${m}-${y}`
}

/** " for GeM Registration", or nothing when the lines are only generic. */
function forService(q: { items?: unknown }): string {
  const service = serviceFromItems(q.items)
  return service ? ` for *${service}*` : ''
}

export function quoteButtons(q: Pick<QuotationRow, 'id' | 'number' | 'total' | 'valid_until'> & { items?: unknown }): InteractiveButtonsPayload {
  return {
    kind: 'buttons',
    body: `Quotation *${q.number}*${forService(q)}.\nAmount: *₹${formatAmount(q.total)}*.\nValid until ${fmtDate(q.valid_until)}.\n\nTap *Accept* to go ahead, or ask us anything.`,
    buttons: [
      { id: quoteReplyId.accept(q.id), title: 'Accept' },
      { id: quoteReplyId.ask(q.id), title: 'Ask a question' },
    ],
  }
}

export const SIGN_BUTTON_TEXT = 'Review and sign'

/** The message under the PDF when the customer has to sign (migration 115). */
export function quoteSignText(q: Pick<QuotationRow, 'number' | 'total' | 'valid_until'> & { items?: unknown }): string {
  return `Quotation *${q.number}*${forService(q)}.\nAmount: *₹${formatAmount(q.total)}*.\nValid until ${fmtDate(q.valid_until)}.\n\nTo accept, tap *${SIGN_BUTTON_TEXT}*, read it and sign with your finger. Your signed copy comes back to this chat. For any questions, just reply here.`
}

/** True when the business wants quotations signed. False if migration 115 has not been run. */
export async function quoteSigningOn(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data, error } = await db.from('invoice_settings').select('quote_sign').eq('account_id', accountId).maybeSingle()
  return !error && (data as { quote_sign?: boolean } | null)?.quote_sign === true
}

/** Sends the "Review and sign" button in the chat. Throws when it cannot. */
async function sendSignButton(db: SupabaseClient, accountId: string, q: QuotationRow, conversationId: string, senderId: string | null) {
  const { markSignRequestSent, quoteSignRequest, signPageUrl } = await import('@/lib/esign/esign')
  const req = await quoteSignRequest(db, accountId, q, senderId)
  const url = signPageUrl(req.token)
  if (!url) throw new Error('The CRM web address is not set, so a signing link cannot be made.')
  await sendMessageToConversation(db, accountId, {
    conversationId,
    messageType: 'interactive',
    interactivePayload: { kind: 'link_button', body: quoteSignText(q), button_text: SIGN_BUTTON_TEXT, url },
    senderId,
  })
  await markSignRequestSent(db, req.id)
}

/** The message of a payment request sent together with the quotation. */
export function quotePaymentText(q: Pick<QuotationRow, 'number' | 'total'>): string {
  return `Payment for quotation *${q.number}*.\nTotal ₹${formatAmount(q.total)}. Tap the button below to pay by UPI.`
}

async function paymentStatus(db: SupabaseClient, paymentId: string | null): Promise<string | null> {
  if (!paymentId) return null
  const { data } = await db.from('payments').select('status').eq('id', paymentId).maybeSingle()
  return (data as { status?: string } | null)?.status ?? null
}

/** Why a payment request cannot go with this quotation now, or null when it can. */
export async function quotePaymentBlock(db: SupabaseClient, accountId: string, q: QuotationRow, conversationId: string | null): Promise<string | null> {
  if (!(await loadPaymentSettings(db, accountId))) return 'Payments are not set up yet. An admin can set them up in Settings > Payments.'
  if (q.total > MAX_AMOUNT_PAISE) return 'The total is over the UPI limit of ₹5,00,000.'
  const status = await paymentStatus(db, q.payment_id)
  if (status === 'pending') return 'A payment request for this quotation is already in the chat, not paid yet.'
  if (status === 'paid') return 'This quotation is already paid.'
  const { chatWindowOpen } = await import('@/lib/esign/esign')
  if (!(await chatWindowOpen(db, conversationId))) {
    return 'The customer has not written in the last 24 hours, so WhatsApp does not allow a payment request now. It goes after they accept.'
  }
  return null
}

/** Sends the "Review and pay" request for the full total. Returns the payment id, or why it did not go. */
export async function requestQuotePayment(
  db: SupabaseClient,
  accountId: string,
  q: QuotationRow,
  senderId: string | null,
  note = quotePaymentText(q),
): Promise<{ id: string } | { error: string }> {
  try {
    const reason = await quotePaymentBlock(db, accountId, q, q.conversation_id)
    if (reason) return { error: reason }
    const payment = await createPaymentRequest(db, accountId, {
      conversationId: q.conversation_id!,
      items: paymentItemsForQuote(q),
      note,
      senderId,
    })
    if (!payment?.id) return { error: 'The payment request was sent but could not be linked to the quotation.' }
    await db.from('quotations').update({ payment_id: payment.id as string }).eq('id', q.id)
    return { id: payment.id as string }
  } catch (err) {
    console.warn('[quotations] payment request failed:', err instanceof Error ? err.message : err)
    return { error: err instanceof Error ? err.message : 'The payment request was not sent.' }
  }
}

// ------------------------------------------------------------
// Making, drawing and sending
// ------------------------------------------------------------

export interface QuoteInput {
  conversationId?: string | null
  contactId?: string | null
  customer: { name: string; phone?: string | null; gstin?: string | null; address?: string | null; country?: string | null }
  placeOfSupply?: string | null
  exportType?: ExportType | null
  lines: InvoiceLineInput[]
  notes?: string
  validDays?: number | null
  createdBy?: string | null
}

export async function issueQuotation(
  db: SupabaseClient,
  accountId: string,
  settings: InvoiceSettings,
  input: QuoteInput,
): Promise<QuotationRow> {
  if (input.lines.length === 0) throw new InvoiceError('Add at least one line.')
  const billOfSupply = !settings.gstRegistered
  const pos =
    input.placeOfSupply && isPlaceOfSupply(input.placeOfSupply)
      ? input.placeOfSupply
      : defaultPlaceOfSupply(settings.stateCode, input.customer.gstin)
  const exportType = exportTypeFor(pos, settings.gstRegistered, input.exportType)
  const totals = computeInvoice(input.lines, {
    sellerState: settings.stateCode,
    placeOfSupply: pos,
    billOfSupply,
    zeroRated: exportType === 'lut',
  })
  if (totals.total <= 0) throw new InvoiceError('The total must be more than zero.')

  const date = indiaDate()
  const fy = financialYear(date)
  const { data: seq, error: seqError } = await db.rpc('next_quotation_seq', { p_account_id: accountId, p_fy: fy })
  if (seqError || typeof seq !== 'number') throw new InvoiceError('Could not get the next quotation number.', 500)
  const days = input.validDays && input.validDays > 0 && input.validDays <= 365 ? input.validDays : settings.quoteValidDays

  const gstin = pos === EXPORT_POS ? null : input.customer.gstin?.trim().toUpperCase() || null
  const { data: row, error } = await db
    .from('quotations')
    .insert({
      account_id: accountId,
      number: invoiceNumber(settings.quotePrefix, fy, seq),
      fy,
      seq,
      quote_date: date,
      valid_until: addDays(date, days),
      doc_type: billOfSupply ? 'bill_of_supply' : 'tax_invoice',
      contact_id: input.contactId ?? null,
      conversation_id: input.conversationId ?? null,
      seller: { ...sellerSnapshot(settings), terms: quoteTermsFor(settings) },
      customer_name: input.customer.name.trim().slice(0, 120),
      customer_phone: input.customer.phone ?? null,
      customer_gstin: gstin && isValidGstin(gstin) ? gstin : null,
      customer_address: (input.customer.address ?? '').trim().slice(0, 400),
      customer_country: pos === EXPORT_POS ? input.customer.country?.trim().slice(0, 60) || null : null,
      place_of_supply: pos,
      export_type: exportType,
      items: totals.lines,
      taxable: totals.taxable,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      total: totals.total,
      notes: (input.notes ?? '').trim().slice(0, 600),
      created_by: input.createdBy ?? null,
    })
    .select(QUOTE_COLUMNS)
    .single()
  if (error || !row) {
    console.error('[quotations] insert failed:', error)
    throw new InvoiceError('Could not save the quotation.', 500)
  }
  const quote = row as QuotationRow
  try {
    return await ensureQuotePdf(db, accountId, quote)
  } catch (err) {
    console.error('[quotations] PDF failed:', err)
    return quote
  }
}

/** What can change on an open quotation. */
export interface QuoteEdit {
  customer: { name: string; phone: string | null; gstin: string | null; address: string; country?: string | null }
  placeOfSupply: string | null
  exportType?: ExportType | null
  lines: InvoiceLineInput[]
  notes: string
  /** Counted from the quotation's own date. Null keeps the last valid day. */
  validDays: number | null
}

/**
 * Edits an open quotation in place: same number and date, totals worked
 * out again under the current settings, PDF redone. It then counts as
 * not sent, so the Accept button on an older copy no longer works (see
 * dispatchQuotationTap), and a waiting e-signature link is withdrawn.
 * Nothing is sent to the customer from here.
 */
export async function editQuotation(
  db: SupabaseClient,
  accountId: string,
  settings: InvoiceSettings,
  quote: QuotationRow,
  edit: QuoteEdit,
): Promise<QuotationRow> {
  if (quote.status !== 'open' || quote.invoice_id) throw new InvoiceError('Only an open quotation can be edited.')
  if (edit.lines.length === 0) throw new InvoiceError('Add at least one line.')
  const validUntil = edit.validDays ? addDays(quote.quote_date, edit.validDays) : quote.valid_until
  if (validUntil < indiaDate()) {
    throw new InvoiceError(
      `The last valid day would be ${fmtDate(validUntil)}, which has passed. Increase the valid days (counted from ${fmtDate(quote.quote_date)}).`,
    )
  }
  const billOfSupply = !settings.gstRegistered
  const pos =
    edit.placeOfSupply && isPlaceOfSupply(edit.placeOfSupply)
      ? edit.placeOfSupply
      : defaultPlaceOfSupply(settings.stateCode, edit.customer.gstin)
  const exportType = exportTypeFor(pos, settings.gstRegistered, edit.exportType)
  const totals = computeInvoice(edit.lines, {
    sellerState: settings.stateCode,
    placeOfSupply: pos,
    billOfSupply,
    zeroRated: exportType === 'lut',
  })
  if (totals.total <= 0) throw new InvoiceError('The total must be more than zero.')

  const digits = (p: string | null) => (p ?? '').replace(/\D/g, '').slice(-10)
  const phoneChanged = digits(edit.customer.phone) !== digits(quote.customer_phone)
  const gstin = pos === EXPORT_POS ? null : edit.customer.gstin?.trim().toUpperCase() || null
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('quotations')
    .update({
      valid_until: validUntil,
      doc_type: billOfSupply ? 'bill_of_supply' : 'tax_invoice',
      seller: { ...sellerSnapshot(settings), terms: quoteTermsFor(settings) },
      customer_name: edit.customer.name.trim().slice(0, 120),
      customer_phone: edit.customer.phone,
      customer_gstin: gstin && isValidGstin(gstin) ? gstin : null,
      customer_address: edit.customer.address.trim().slice(0, 400),
      customer_country: pos === EXPORT_POS ? edit.customer.country?.trim().slice(0, 60) || null : null,
      place_of_supply: pos,
      export_type: exportType,
      items: totals.lines,
      taxable: totals.taxable,
      cgst: totals.cgst,
      sgst: totals.sgst,
      igst: totals.igst,
      total: totals.total,
      notes: edit.notes.trim().slice(0, 600),
      // Drawn again below, or the next time it is opened if that fails.
      pdf_path: null,
      sent_at: null,
      send_error: null,
      emailed_at: null,
      email_error: null,
      // A request sent earlier was for the old amount.
      payment_id: null,
      updated_at: now,
      // A new number belongs to another chat; the next send finds it.
      ...(phoneChanged ? { conversation_id: null, contact_id: null } : {}),
    })
    .eq('id', quote.id)
    .eq('account_id', accountId)
    .eq('status', 'open')
    .is('invoice_id', null)
    .select(QUOTE_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[quotations] edit failed:', error)
    throw new InvoiceError('Could not save the changes.', 500)
  }
  if (!data) throw new InvoiceError('Only an open quotation can be edited.')
  // The signing link shows the old PDF; it has to be sent again.
  await db
    .from('signature_requests')
    .update({ status: 'cancelled', updated_at: now })
    .eq('quotation_id', quote.id)
    .eq('status', 'pending')
  const saved = data as QuotationRow
  try {
    return await ensureQuotePdf(db, accountId, saved, true)
  } catch (err) {
    console.error('[quotations] PDF failed:', err)
    return saved
  }
}

export function quotePdfPath(accountId: string, q: Pick<QuotationRow, 'fy' | 'number'>): string {
  return `account-${accountId}/quotations/${q.fy}/${q.number.replace(/\//g, '-')}.pdf`
}

export async function ensureQuotePdf(
  db: SupabaseClient,
  accountId: string,
  q: QuotationRow,
  force = false,
): Promise<QuotationRow> {
  if (q.pdf_path && !force) return q
  const { signature, logo, brandColor } = await loadPdfBranding(db, accountId)
  const lines = Array.isArray(q.items) ? q.items : []
  const images = await loadLineImages(db, accountId, lines)
  const bytes = await renderInvoicePdf({
    images,
    kind: 'quotation',
    number: q.number,
    date: q.quote_date,
    validUntil: q.valid_until,
    docType: q.doc_type,
    seller: q.seller,
    customer: { name: q.customer_name, phone: q.customer_phone, gstin: q.customer_gstin, address: q.customer_address, country: q.customer_country ?? null },
    placeOfSupply: q.place_of_supply,
    exportType: q.export_type ?? null,
    totals: { lines, taxable: q.taxable, cgst: q.cgst, sgst: q.sgst, igst: q.igst, total: q.total },
    paid: null,
    notes: q.notes,
    cancelled: q.status === 'cancelled',
    signature,
    logo,
    brandColor,
  })
  const path = quotePdfPath(accountId, q)
  const { error } = await db.storage
    .from(PRIVATE_FILES_BUCKET)
    .upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (error) throw new Error(`upload failed: ${error.message}`)
  if (q.pdf_path !== path) {
    await db.from('quotations').update({ pdf_path: path, updated_at: new Date().toISOString() }).eq('id', q.id)
  }
  return { ...q, pdf_path: path }
}

/** Why this quotation cannot have a proforma now, or null when it can. */
export function proformaBlock(q: Pick<QuotationRow, 'status' | 'valid_until' | 'invoice_id'>): string | null {
  if (q.invoice_id) return 'This quotation already has an invoice.'
  if (q.status === 'cancelled' || q.status === 'declined') return 'A cancelled or declined quotation cannot have a proforma.'
  if (isExpired(q)) return 'This quotation has expired. Make a new one.'
  return null
}

/** Gives the quotation its proforma number the first time. It keeps that number after. */
export async function assignProforma(db: SupabaseClient, accountId: string, q: QuotationRow): Promise<QuotationRow> {
  if (q.proforma_number) return q
  const blocked = proformaBlock(q)
  if (blocked) throw new InvoiceError(blocked)
  const date = indiaDate()
  const fy = financialYear(date)
  const { data: seq, error: seqError } = await db.rpc('next_proforma_seq', { p_account_id: accountId, p_fy: fy })
  if (seqError || typeof seq !== 'number') throw new InvoiceError('Could not get the next proforma number.', 500)
  const { error } = await db
    .from('quotations')
    .update({ proforma_number: invoiceNumber('PI', fy, seq), proforma_date: date, updated_at: new Date().toISOString() })
    .eq('id', q.id)
    .eq('account_id', accountId)
    .is('proforma_number', null)
  if (error) throw new InvoiceError('Could not save the proforma number.', 500)
  // Read back: two people may have asked at once, and the first number stays.
  const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', q.id).eq('account_id', accountId).maybeSingle()
  const saved = data as QuotationRow | null
  if (!saved?.proforma_number) throw new InvoiceError('Could not save the proforma number.', 500)
  return saved
}

/** Draws the proforma afresh, so it always matches the quotation as it is now. */
export async function ensureProformaPdf(db: SupabaseClient, accountId: string, q: QuotationRow): Promise<string> {
  if (!q.proforma_number) throw new InvoiceError('Make the proforma first.')
  const { signature, logo, brandColor } = await loadPdfBranding(db, accountId)
  const lines = Array.isArray(q.items) ? q.items : []
  const images = await loadLineImages(db, accountId, lines)
  const bytes = await renderInvoicePdf({
    images,
    kind: 'proforma',
    number: q.proforma_number,
    reference: q.number,
    date: q.proforma_date ?? indiaDate(),
    validUntil: q.valid_until,
    docType: q.doc_type,
    seller: q.seller,
    customer: { name: q.customer_name, phone: q.customer_phone, gstin: q.customer_gstin, address: q.customer_address, country: q.customer_country ?? null },
    placeOfSupply: q.place_of_supply,
    exportType: q.export_type ?? null,
    totals: { lines, taxable: q.taxable, cgst: q.cgst, sgst: q.sgst, igst: q.igst, total: q.total },
    paid: null,
    notes: q.notes,
    cancelled: q.status === 'cancelled',
    signature,
    logo,
    brandColor,
  })
  const path = `account-${accountId}/quotations/proforma/${q.proforma_number.replace(/\//g, '-')}.pdf`
  const { error } = await db.storage
    .from(PRIVATE_FILES_BUCKET)
    .upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (error) throw new Error(`upload failed: ${error.message}`)
  return path
}

/**
 * Sends the quotation on both channels: WhatsApp when a number is
 * connected, and by email when the customer has an email address
 * (migration 109). Never throws; outcomes are returned in `delivery`.
 * `askPayment` also sends a WhatsApp payment request for the total.
 */
export async function sendQuotation(
  db: SupabaseClient,
  accountId: string,
  quote: QuotationRow,
  senderId: string | null = null,
  opts: { whatsapp?: boolean; askPayment?: boolean } = {},
): Promise<QuotationRow> {
  const { emailDocument, hasWhatsApp, skipped } = await import('@/lib/documents/deliver')
  if (quote.status !== 'open' || isExpired(quote)) {
    const row = await sendQuotationOnWhatsApp(db, accountId, quote, senderId)
    const failed = { status: 'failed' as const, detail: row.send_error }
    return { ...row, delivery: { whatsapp: failed, email: { ...failed, to: null } } }
  }
  let row = quote
  let whatsapp: Delivery['whatsapp']
  if (opts.whatsapp === false) whatsapp = skipped('no_chat')
  else if (!(await hasWhatsApp(db, accountId))) whatsapp = skipped('not_connected')
  else {
    row = await sendQuotationOnWhatsApp(db, accountId, quote, senderId)
    whatsapp = row.send_error ? { status: 'failed', detail: row.send_error } : { status: 'sent', detail: null }
  }
  let paymentError: string | undefined
  if (opts.askPayment && whatsapp.status === 'sent') {
    const asked = await requestQuotePayment(db, accountId, row, senderId)
    if ('error' in asked) paymentError = asked.error
    else row = { ...row, payment_id: asked.id }
  }
  const email = await emailDocument(db, accountId, { kind: 'quotation', id: quote.id, userId: senderId })
  return {
    ...row,
    ...(paymentError ? { paymentError } : {}),
    ...(email.status === 'sent' ? { email_to: email.to, emailed_at: new Date().toISOString(), email_error: null } : {}),
    ...(email.status === 'failed' ? { email_to: email.to, email_error: email.detail } : {}),
    delivery: { whatsapp, email },
  }
}

/**
 * Sends the PDF and the Accept / Ask a question buttons in the chat, or
 * the Review and sign button when quotations have to be signed.
 * Never throws: the outcome is kept on the quotation.
 */
async function sendQuotationOnWhatsApp(
  db: SupabaseClient,
  accountId: string,
  quote: QuotationRow,
  senderId: string | null = null,
): Promise<QuotationRow> {
  const now = new Date().toISOString()
  const fail = async (message: string) => {
    await db.from('quotations').update({ send_error: message, updated_at: now }).eq('id', quote.id)
    return { ...quote, send_error: message }
  }
  if (quote.status !== 'open') return fail('Only an open quotation can be sent.')
  if (isExpired(quote)) return fail('This quotation has expired. Make a new one.')
  if (!quote.conversation_id) {
    // Typed-in customer: find or start their WhatsApp chat from the number.
    let phone = quote.customer_phone ?? ''
    if (!phone && quote.contact_id) {
      const { data } = await db.from('contacts').select('phone').eq('id', quote.contact_id).maybeSingle()
      phone = (data as { phone?: string | null } | null)?.phone ?? ''
    }
    const e164 = normalizeStorePhone(phone, '91')
    if (!e164) return fail('This quotation has no WhatsApp number to send it to.')
    try {
      const resolved = await resolveConversationByPhone(db, accountId, e164, quote.customer_name || null)
      await db
        .from('quotations')
        .update({ conversation_id: resolved.conversationId, contact_id: quote.contact_id ?? resolved.contactId })
        .eq('id', quote.id)
      quote = { ...quote, conversation_id: resolved.conversationId, contact_id: quote.contact_id ?? resolved.contactId }
    } catch (err) {
      return fail((err instanceof Error ? err.message : 'Could not find the WhatsApp chat.').slice(0, 300))
    }
  }

  try {
    const q = await ensureQuotePdf(db, accountId, quote)
    const path = q.pdf_path!
    const signing = await quoteSigningOn(db, accountId)
    if (signing) {
      const esign = await import('@/lib/esign/esign')
      if (!(await esign.chatWindowOpen(db, q.conversation_id))) {
        // Only an approved template can reach a chat that has been quiet for a day.
        if (!(await esign.quietQuoteReady(db, accountId))) return fail(esign.NEEDS_TEMPLATE)
        const req = await esign.quoteSignRequest(db, accountId, q, senderId)
        const reason = await esign.sendSignatureRequest(db, req.id, senderId)
        if (reason) return fail(reason.slice(0, 300))
        await db.from('quotations').update({ sent_at: now, send_error: null, updated_at: now }).eq('id', q.id)
        return { ...q, sent_at: now, send_error: null }
      }
    }
    const { data: signed, error: signError } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(path, 3600)
    if (signError || !signed?.signedUrl) throw new Error('Could not make a link to the PDF.')

    const doc = await sendMessageToConversation(db, accountId, {
      conversationId: q.conversation_id!,
      messageType: 'document',
      mediaUrl: signed.signedUrl,
      filename: `${q.number.replace(/\//g, '-')}.pdf`,
      contentText: `Quotation ${q.number}`,
      senderId,
    })
    await db.from('messages').update({ media_url: privateFileUrl(path) }).eq('id', doc.messageId)
    if (signing) await sendSignButton(db, accountId, q, q.conversation_id!, senderId)
    else {
      await sendMessageToConversation(db, accountId, {
        conversationId: q.conversation_id!,
        messageType: 'interactive',
        interactivePayload: quoteButtons(q),
        senderId,
      })
    }
    await db.from('quotations').update({ sent_at: now, send_error: null, updated_at: now }).eq('id', q.id)
    return { ...q, sent_at: now, send_error: null }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sending failed.'
    console.warn('[quotations] send failed:', message)
    return fail(message.slice(0, 300))
  }
}

/** Makes an invoice from a quotation (after payment, or by hand). */
export async function invoiceFromQuote(
  db: SupabaseClient,
  accountId: string,
  settings: InvoiceSettings,
  q: QuotationRow,
  opts: {
    paid: { method: string | null; transactionId: string | null; paidAt: string } | null
    paymentId?: string | null
    createdBy?: string | null
  },
): Promise<InvoiceRow> {
  const invoice = await issueInvoice(db, accountId, settings, {
    paymentId: opts.paymentId ?? null,
    conversationId: q.conversation_id,
    contactId: q.contact_id,
    customer: { name: q.customer_name, phone: q.customer_phone, gstin: q.customer_gstin, address: q.customer_address, country: q.customer_country ?? null },
    placeOfSupply: q.place_of_supply,
    exportType: q.export_type ?? null,
    lines: quoteLinesAsInputs(q.items),
    paid: opts.paid,
    notes: q.notes,
    createdBy: opts.createdBy ?? null,
  })
  await db
    .from('quotations')
    .update({ invoice_id: invoice.id, updated_at: new Date().toISOString() })
    .eq('id', q.id)
  return invoice
}

// ------------------------------------------------------------
// Customer taps (webhook)
// ------------------------------------------------------------

async function sendText(accountId: string, conversationId: string, text: string) {
  await sendMessageToConversation(supabaseAdmin(), accountId, { conversationId, messageType: 'text', contentText: text })
}

/**
 * Handles a tap on a quotation's Accept or Ask a question button.
 * Returns true when it answered. Never throws.
 */
export async function dispatchQuotationTap(args: {
  accountId: string
  conversationId: string
  replyId: string | null
}): Promise<boolean> {
  const reply = parseQuoteReplyId(args.replyId)
  if (!reply) return false
  const { accountId, conversationId } = args
  const db = supabaseAdmin()
  try {
    const { data } = await db
      .from('quotations')
      .select(QUOTE_COLUMNS)
      .eq('id', reply.quoteId)
      .eq('account_id', accountId)
      .maybeSingle()
    const q = data as QuotationRow | null
    // Only the chat it was sent to can act on it.
    if (!q || q.conversation_id !== conversationId) {
      await sendText(accountId, conversationId, 'Thank you! Our team will get back to you shortly.')
      return true
    }

    if (reply.action === 'ask') {
      await sendText(accountId, conversationId, `Sure! Please type your question about quotation *${q.number}* and our team will reply soon.`)
      return true
    }

    // Accept.
    if (q.status === 'accepted') {
      await sendText(accountId, conversationId, `Quotation *${q.number}* is already accepted. Thank you!`)
      return true
    }
    if (q.status !== 'open') {
      await sendText(accountId, conversationId, `Quotation *${q.number}* is no longer open. Our team will get back to you.`)
      return true
    }
    if (isExpired(q)) {
      await sendText(
        accountId,
        conversationId,
        `Quotation *${q.number}* expired on ${fmtDate(q.valid_until)}. Our team will send you a fresh one.`,
      )
      return true
    }

    // Edited since it was sent: the customer has not seen these amounts.
    if (!q.sent_at) {
      await sendText(accountId, conversationId, `Quotation *${q.number}* has been updated. Our team will send you the new copy.`)
      return true
    }

    // Sent with an Accept button before signing was switched on.
    if (await quoteSigningOn(db, accountId)) {
      await sendSignButton(db, accountId, q, conversationId, null)
      return true
    }

    const now = new Date().toISOString()
    const { data: claimed } = await db
      .from('quotations')
      .update({ status: 'accepted', accepted_at: now, updated_at: now })
      .eq('id', q.id)
      .eq('status', 'open')
      .not('sent_at', 'is', null)
      .select('id')
    if (!claimed || claimed.length === 0) return true // a double tap: the first one answers

    await afterQuoteAccepted(db, accountId, q, conversationId)
    return true
  } catch (err) {
    console.error('[quotations] tap handling failed:', err instanceof Error ? err.message : err)
    try {
      await sendText(accountId, conversationId, 'Thank you! Our team will get back to you shortly.')
    } catch {
      // nothing more we can do
    }
    return true
  }
}

/**
 * After a quotation was accepted (button tap or e-signature): send the
 * UPI payment request when payments are set up, else a thank you. When
 * the request already went with the quotation, it is not sent again.
 */
export async function afterQuoteAccepted(
  db: SupabaseClient,
  accountId: string,
  q: QuotationRow,
  conversationId: string,
): Promise<void> {
  const asked = await paymentStatus(db, q.payment_id)
  const paySettings = await loadPaymentSettings(db, accountId)
  if (asked === 'pending' || asked === 'paid') {
    await sendText(
      accountId,
      conversationId,
      `Thank you for accepting quotation *${q.number}*! ${asked === 'paid' ? 'We have received your payment.' : 'You can pay with the payment request we sent above.'}`,
    )
  } else if (!paySettings || q.total > MAX_AMOUNT_PAISE) {
    await sendText(
      accountId,
      conversationId,
      `Thank you for accepting quotation *${q.number}*! Our team will share the payment details shortly.`,
    )
  } else {
    const payment = await createPaymentRequest(db, accountId, {
      conversationId,
      items: paymentItemsForQuote(q),
      note: `Thank you for accepting quotation *${q.number}*!\nTotal ₹${formatAmount(q.total)}. Tap the button below to pay by UPI.`,
      settings: paySettings,
    })
    if (payment?.id) {
      await db.from('quotations').update({ payment_id: payment.id as string }).eq('id', q.id)
    }
  }
  const { syncLater } = await import('@/lib/integrations/document-sync')
  syncLater(db, accountId, { quoteId: q.id })
}

/** For onPaymentPaid: the quotation a payment came from, if any. */
export async function quoteForPayment(db: SupabaseClient, accountId: string, paymentId: string): Promise<QuotationRow | null> {
  const { data } = await db
    .from('quotations')
    .select(QUOTE_COLUMNS)
    .eq('account_id', accountId)
    .eq('payment_id', paymentId)
    .maybeSingle()
  return (data as QuotationRow | null) ?? null
}

export { loadInvoiceSettings }
