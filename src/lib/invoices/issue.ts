// ============================================================
// Making and sending GST invoices (migration 070).
//
// When a WhatsApp payment is marked paid, onPaymentPaid():
//   1. takes catalog stock off, once per payment;
//   2. if the business has filled in its invoice details and left
//      "send automatically" on, makes the invoice and sends the PDF in
//      the same chat.
// Invoices can also be made by hand from the Invoices page.
//
// PDFs are private files (customer-files bucket). Meta fetches the PDF
// through a signed link that lasts an hour; the chat keeps a CRM link
// that only signed in members can open.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  computeInvoice,
  EXPORT_POS,
  exportTypeFor,
  financialYear,
  formatAmount,
  indiaDate,
  invoiceNumber,
  isPlaceOfSupply,
  isValidGstin,
  type ExportType,
  type InvoiceLine,
  type InvoiceLineInput,
} from '@/lib/invoices/gst'
import { renderInvoicePdf, type InvoicePdfInput, type SellerSnapshot } from '@/lib/invoices/pdf'
import { LINE_IMAGE_BUCKET, LINE_IMAGE_MAX_BYTES, ownsLineImage } from '@/lib/invoices/line-image'
import { dueDateFor, ensurePayToken, payPageUrl, sendInvoicePayRequest, sendPayButton } from '@/lib/invoices/reminders'
import type { PaymentItem } from '@/lib/payments/whatsapp-pay'
import { loadContactBilling } from '@/lib/contacts/address'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import { normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import type { Delivery } from '@/lib/documents/deliver'

export class InvoiceError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'InvoiceError'
    this.status = status
  }
}

// ------------------------------------------------------------
// Settings
// ------------------------------------------------------------

/** tax_invoice when GST registered; otherwise invoice or bill_of_supply. */
export type DocType = 'tax_invoice' | 'bill_of_supply' | 'invoice'
export type UntaxedTitle = 'invoice' | 'bill_of_supply'

/** The document type new invoices get under these settings. */
export function docTypeFor(s: Pick<InvoiceSettings, 'gstRegistered' | 'untaxedTitle'>): DocType {
  return s.gstRegistered ? 'tax_invoice' : s.untaxedTitle
}

/** Title printed on the PDF. */
export function docTitle(t: DocType): string {
  return t === 'tax_invoice' ? 'TAX INVOICE' : t === 'bill_of_supply' ? 'BILL OF SUPPLY' : 'INVOICE'
}

/** Name in exports and lists. */
export function docLabel(t: DocType): string {
  return t === 'tax_invoice' ? 'Tax Invoice' : t === 'bill_of_supply' ? 'Bill of Supply' : 'Invoice'
}

export interface InvoiceSettings {
  legalName: string
  tradeName: string | null
  gstRegistered: boolean
  gstin: string | null
  address: string
  stateCode: string
  phone: string | null
  email: string | null
  prefix: string
  bankDetails: string
  terms: string
  /** Printed on quotations instead of terms; empty means use terms (migration 108). */
  quoteTerms: string
  defaultGstRate: number
  defaultHsnSac: string | null
  autoSend: boolean
  quotePrefix: string
  quoteValidDays: number
  untaxedTitle: UntaxedTitle
  /** Printed title when GST registered: "TAX INVOICE" or plain "INVOICE" (migration 096). */
  gstTitle: 'tax_invoice' | 'invoice'
  /** '#RRGGBB' for invoices, quotations and the pay page, or null (migration 097). */
  brandColor: string | null
  /** LUT reference (ARN) for exports without IGST, or null (migration 099). */
  lutArn: string | null
  /** Documents also sent by email: invoice, quotation, reminder (migration 109). */
  emailDocs: string[]
}

export const SETTINGS_COLUMNS =
  'legal_name, trade_name, gst_registered, gstin, address, state_code, phone, email, prefix, bank_details, terms, quote_terms, default_gst_rate, default_hsn_sac, auto_send, quote_prefix, quote_valid_days, untaxed_title, gst_title, brand_color, lut_arn, email_docs'

export function rowToSettings(r: Record<string, unknown>): InvoiceSettings {
  return {
    legalName: String(r.legal_name ?? ''),
    tradeName: (r.trade_name as string | null) ?? null,
    gstRegistered: r.gst_registered !== false,
    gstin: (r.gstin as string | null) ?? null,
    address: String(r.address ?? ''),
    stateCode: String(r.state_code ?? ''),
    phone: (r.phone as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    prefix: String(r.prefix ?? 'INV'),
    bankDetails: String(r.bank_details ?? ''),
    terms: String(r.terms ?? ''),
    quoteTerms: String(r.quote_terms ?? ''),
    defaultGstRate: Number(r.default_gst_rate ?? 0),
    defaultHsnSac: (r.default_hsn_sac as string | null) ?? null,
    autoSend: r.auto_send !== false,
    quotePrefix: String(r.quote_prefix ?? 'QT'),
    quoteValidDays: Number(r.quote_valid_days ?? 15),
    untaxedTitle: r.untaxed_title === 'bill_of_supply' ? 'bill_of_supply' : 'invoice',
    gstTitle: r.gst_title === 'invoice' ? 'invoice' : 'tax_invoice',
    brandColor: typeof r.brand_color === 'string' && HEX_COLOR_RE.test(r.brand_color) ? r.brand_color : null,
    lutArn: typeof r.lut_arn === 'string' && r.lut_arn.trim() ? r.lut_arn.trim() : null,
    emailDocs: Array.isArray(r.email_docs) ? (r.email_docs as unknown[]).filter((x): x is string => typeof x === 'string') : ['invoice', 'quotation', 'reminder'],
  }
}

export async function loadInvoiceSettings(db: SupabaseClient, accountId: string): Promise<InvoiceSettings | null> {
  const { data } = await db.from('invoice_settings').select(SETTINGS_COLUMNS).eq('account_id', accountId).maybeSingle()
  return data ? rowToSettings(data) : null
}

export function sellerSnapshot(s: InvoiceSettings): SellerSnapshot {
  return {
    legalName: s.legalName,
    tradeName: s.tradeName,
    gstRegistered: s.gstRegistered,
    gstin: s.gstRegistered ? s.gstin : null,
    address: s.address,
    stateCode: s.stateCode,
    phone: s.phone,
    email: s.email,
    bankDetails: s.bankDetails,
    terms: s.terms,
    lutArn: s.gstRegistered ? s.lutArn : null,
  }
}

// ------------------------------------------------------------
// Invoices
// ------------------------------------------------------------

export const INVOICE_COLUMNS =
  'id, number, fy, seq, invoice_date, doc_type, status, contact_id, conversation_id, payment_id, seller, customer_name, customer_phone, customer_gstin, customer_address, customer_country, place_of_supply, export_type, items, taxable, cgst, sgst, igst, total, payment_method, transaction_id, paid_at, notes, pdf_path, sent_at, send_error, cancelled_at, created_at, email_to, emailed_at, email_error, receipt_number, receipt_date, receipt_sent_at'

export interface InvoiceRow {
  id: string
  number: string
  fy: string
  seq: number
  invoice_date: string
  doc_type: DocType
  status: 'unpaid' | 'paid' | 'cancelled'
  contact_id: string | null
  conversation_id: string | null
  payment_id: string | null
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
  payment_method: string | null
  transaction_id: string | null
  paid_at: string | null
  notes: string
  pdf_path: string | null
  sent_at: string | null
  send_error: string | null
  cancelled_at: string | null
  created_at: string
  /** Email copy (migration 109). */
  email_to?: string | null
  emailed_at?: string | null
  email_error?: string | null
  /** Payment receipt (migration 128). */
  receipt_number?: string | null
  receipt_date?: string | null
  receipt_sent_at?: string | null
  /** Set by sendInvoice: what happened on each channel. Not stored. */
  delivery?: Delivery
}

export interface IssueInput {
  paymentId?: string | null
  conversationId?: string | null
  contactId?: string | null
  customer: { name: string; phone?: string | null; gstin?: string | null; address?: string | null; country?: string | null }
  /**
   * For invoices the CRM makes by itself: address, GSTIN and state left
   * empty here are taken from the contact. Not used for typed invoices,
   * where the form already shows them and an empty field is a choice.
   */
  fillFromContact?: boolean
  /** Two digit state code, or "96" outside India. Defaults to the customer's GSTIN state, else the seller's. */
  placeOfSupply?: string | null
  /** Exports only: "lut" (default) or "igst". */
  exportType?: ExportType | null
  lines: InvoiceLineInput[]
  paid: { method: string | null; transactionId: string | null; paidAt: string } | null
  notes?: string
  createdBy?: string | null
  /** Defaults to today in India (or the payment date). */
  date?: string
  /** Unpaid invoices only. Defaults to the date plus the account's due days. */
  dueDate?: string
}

/** Where the place of supply comes from when none is given. */
export function defaultPlaceOfSupply(sellerState: string, customerGstin?: string | null): string {
  if (customerGstin && isValidGstin(customerGstin)) return customerGstin.trim().toUpperCase().slice(0, 2)
  return sellerState
}

/** Lines for a payment: catalog lines carry their own GST, others use the defaults. */
export function linesFromPayment(
  payment: { items: unknown; amount: number; description: string | null },
  settings: Pick<InvoiceSettings, 'defaultGstRate' | 'defaultHsnSac'>,
): InvoiceLineInput[] {
  const items = (Array.isArray(payment.items) ? payment.items : []) as PaymentItem[]
  const lines: InvoiceLineInput[] = items
    .filter((it) => it && typeof it.name === 'string' && Number.isInteger(it.amount) && Number.isInteger(it.quantity) && it.quantity > 0)
    .map((it) => {
      const fromCatalog = typeof it.catalog_item_id === 'string'
      return {
        name: it.name,
        hsnSac: fromCatalog ? (it.hsn_sac ?? settings.defaultHsnSac) : settings.defaultHsnSac,
        quantity: it.quantity,
        unitPrice: it.amount,
        gstRate: fromCatalog && typeof it.gst_rate === 'number' ? it.gst_rate : settings.defaultGstRate,
      }
    })
  const sum = lines.reduce((s, l) => s + l.unitPrice * l.quantity, 0)
  if (lines.length > 0 && sum === payment.amount) return lines
  // No usable lines, or they don't add up to what was paid: one line for the lot.
  return [
    {
      name: payment.description?.trim() || 'Payment',
      hsnSac: settings.defaultHsnSac,
      quantity: 1,
      unitPrice: payment.amount,
      gstRate: settings.defaultGstRate,
    },
  ]
}

async function findByPayment(db: SupabaseClient, accountId: string, paymentId: string): Promise<InvoiceRow | null> {
  const { data } = await db
    .from('invoices')
    .select(INVOICE_COLUMNS)
    .eq('account_id', accountId)
    .eq('payment_id', paymentId)
    .maybeSingle()
  return (data as InvoiceRow | null) ?? null
}

/** Fills the customer details that were left empty from the contact. */
async function withContactBilling(
  db: SupabaseClient,
  accountId: string,
  settings: InvoiceSettings,
  input: IssueInput,
): Promise<IssueInput> {
  const saved = await loadContactBilling(db, accountId, input.contactId, input.customer.name)
  if (!saved) return input
  return {
    ...input,
    customer: {
      ...input.customer,
      address: input.customer.address?.trim() || saved.address,
      gstin: input.customer.gstin?.trim() || saved.gstin || null,
      country: input.customer.country?.trim() || saved.country || null,
    },
    placeOfSupply: input.placeOfSupply || saved.placeOfSupply || null,
    // Without a LUT on file, an export made automatically keeps its IGST.
    exportType: input.exportType ?? (settings.lutArn ? 'lut' : 'igst'),
  }
}

/**
 * Makes an invoice and its PDF. For a payment it is made once: a second
 * call returns the first invoice.
 */
export async function issueInvoice(
  db: SupabaseClient,
  accountId: string,
  settings: InvoiceSettings,
  input: IssueInput,
): Promise<InvoiceRow> {
  if (input.paymentId) {
    const existing = await findByPayment(db, accountId, input.paymentId)
    if (existing) return existing
  }
  if (input.lines.length === 0) throw new InvoiceError('Add at least one line.')
  if (input.fillFromContact) input = await withContactBilling(db, accountId, settings, input)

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
  if (totals.total <= 0) throw new InvoiceError('The invoice total must be more than zero.')

  const date = input.date ?? indiaDate(input.paid ? new Date(input.paid.paidAt) : new Date())
  const fy = financialYear(date)
  const { data: seq, error: seqError } = await db.rpc('next_invoice_seq', { p_account_id: accountId, p_fy: fy })
  if (seqError || typeof seq !== 'number') throw new InvoiceError('Could not get the next invoice number.', 500)

  // A customer outside India has no GSTIN.
  const gstin = pos === EXPORT_POS ? null : input.customer.gstin?.trim().toUpperCase() || null
  const { data: row, error } = await db
    .from('invoices')
    .insert({
      account_id: accountId,
      number: invoiceNumber(settings.prefix, fy, seq),
      fy,
      seq,
      invoice_date: date,
      doc_type: docTypeFor(settings),
      status: input.paid ? 'paid' : 'unpaid',
      contact_id: input.contactId ?? null,
      conversation_id: input.conversationId ?? null,
      payment_id: input.paymentId ?? null,
      seller: sellerSnapshot(settings),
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
      payment_method: input.paid?.method ?? null,
      transaction_id: input.paid?.transactionId ?? null,
      paid_at: input.paid?.paidAt ?? null,
      notes: (input.notes ?? '').trim().slice(0, 600),
      created_by: input.createdBy ?? null,
    })
    .select(INVOICE_COLUMNS)
    .single()
  if (error || !row) {
    // Two paid events for the same payment at once: the other one won.
    if (error?.code === '23505' && input.paymentId) {
      const existing = await findByPayment(db, accountId, input.paymentId)
      if (existing) return existing
    }
    console.error('[invoices] insert failed:', error)
    throw new InvoiceError('Could not save the invoice.', 500)
  }

  const invoice = row as InvoiceRow
  if (!input.paid) {
    // Payment reminders (migration 085). A separate update, so invoices
    // still work before that migration is run.
    const due = input.dueDate ?? (await dueDateFor(db, accountId, date))
    const { error: dueError } = await db.from('invoices').update({ due_date: due }).eq('id', invoice.id)
    if (dueError && !/due_date/.test(dueError.message)) console.warn('[invoices] due date not saved:', dueError.message)
  }
  try {
    return await ensurePdf(db, accountId, invoice)
  } catch (err) {
    // The invoice stands; the PDF is made again when it is opened or sent.
    console.error('[invoices] PDF failed:', err)
    return invoice
  }
}

export function pdfInputFromRow(inv: InvoiceRow): InvoicePdfInput {
  const lines = Array.isArray(inv.items) ? inv.items : []
  return {
    number: inv.number,
    date: inv.invoice_date,
    docType: inv.doc_type,
    seller: inv.seller,
    customer: {
      name: inv.customer_name,
      phone: inv.customer_phone,
      gstin: inv.customer_gstin,
      address: inv.customer_address,
      country: inv.customer_country ?? null,
    },
    placeOfSupply: inv.place_of_supply,
    exportType: inv.export_type ?? null,
    totals: { lines, taxable: inv.taxable, cgst: inv.cgst, sgst: inv.sgst, igst: inv.igst, total: inv.total },
    paid:
      inv.status === 'paid' && inv.paid_at
        ? { method: inv.payment_method, transactionId: inv.transaction_id, paidAt: inv.paid_at }
        : null,
    notes: inv.notes,
    cancelled: inv.status === 'cancelled',
  }
}

export function invoicePdfPath(accountId: string, inv: Pick<InvoiceRow, 'fy' | 'number'>): string {
  return `account-${accountId}/invoices/${inv.fy}/${inv.number.replace(/\//g, '-')}.pdf`
}

/** The business's signature image (one per account, private). */
export function signaturePath(accountId: string): string {
  return `account-${accountId}/invoices/signature`
}

export const SIGNATURE_MAX_BYTES = 1024 * 1024

export const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/

/** The logo printed on invoices and quotations (migration 097). */
export function logoPath(accountId: string): string {
  return `account-${accountId}/invoices/logo`
}

export const LOGO_MAX_BYTES = 1024 * 1024

export async function loadLogo(db: SupabaseClient, accountId: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).download(logoPath(accountId))
  if (error || !data) return null
  const bytes = new Uint8Array(await data.arrayBuffer())
  return imageType(bytes) ? bytes : null
}

/** Everything a PDF needs beyond the document itself: signature, logo, colour, title. */
export async function loadPdfBranding(db: SupabaseClient, accountId: string) {
  const [signature, logo, settings] = await Promise.all([
    loadSignature(db, accountId),
    loadLogo(db, accountId),
    loadInvoiceSettings(db, accountId).catch(() => null),
  ])
  return { signature, logo, brandColor: settings?.brandColor ?? null, plainTitle: settings?.gstTitle === 'invoice' }
}

/** Stored PDFs are drawn again the next time they are opened (after a branding change). */
export async function forgetStoredPdfs(db: SupabaseClient, accountId: string): Promise<void> {
  await Promise.all([
    db.from('invoices').update({ pdf_path: null }).eq('account_id', accountId),
    db.from('quotations').update({ pdf_path: null }).eq('account_id', accountId),
  ])
}

/** PNG or JPEG, judged by the file's first bytes, or null. */
export function imageType(b: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  return null
}

export async function loadSignature(db: SupabaseClient, accountId: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).download(signaturePath(accountId))
  if (error || !data) return null
  const bytes = new Uint8Array(await data.arrayBuffer())
  return imageType(bytes) ? bytes : null
}

/** The pictures on a document's lines, only ever from this account's folder. */
export async function loadLineImages(db: SupabaseClient, accountId: string, lines: InvoiceLine[]) {
  const paths = [...new Set(lines.map((l) => l.image).filter((p) => ownsLineImage(p, accountId)))] as string[]
  const images = new Map<string, Uint8Array>()
  await Promise.all(
    paths.map(async (path) => {
      const { data, error } = await db.storage.from(LINE_IMAGE_BUCKET).download(path)
      if (error || !data) return
      const bytes = new Uint8Array(await data.arrayBuffer())
      if (bytes.length <= LINE_IMAGE_MAX_BYTES && imageType(bytes)) images.set(path, bytes)
    }),
  )
  return images
}

/** Draws the PDF and stores it. `force` redraws one that exists (after a change). */
export async function ensurePdf(
  db: SupabaseClient,
  accountId: string,
  inv: InvoiceRow,
  force = false,
): Promise<InvoiceRow> {
  if (inv.pdf_path && !force) return inv
  const branding = await loadPdfBranding(db, accountId)
  const input = pdfInputFromRow(inv)
  const images = await loadLineImages(db, accountId, input.totals.lines)
  const bytes = await renderInvoicePdf({ ...input, ...branding, images })
  const path = invoicePdfPath(accountId, inv)
  const { error } = await db.storage
    .from(PRIVATE_FILES_BUCKET)
    .upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (error) throw new Error(`upload failed: ${error.message}`)
  if (inv.pdf_path !== path) {
    await db.from('invoices').update({ pdf_path: path, updated_at: new Date().toISOString() }).eq('id', inv.id)
  }
  return { ...inv, pdf_path: path }
}

export function invoiceCaption(inv: Pick<InvoiceRow, 'number' | 'total' | 'doc_type'>, payLink: string | null = null): string {
  const kind = inv.doc_type === 'bill_of_supply' ? 'Bill' : 'Invoice'
  if (!payLink) return `${kind} ${inv.number} for ₹${formatAmount(inv.total)}. Thank you!`
  return `${kind} ${inv.number} for ₹${formatAmount(inv.total)}.\n\nView and pay by UPI: ${payLink}\n\nThank you!`
}

/** What can change on an unpaid invoice. */
export interface InvoiceEdit {
  customer: { name: string; phone: string | null; gstin: string | null; address: string; country?: string | null }
  placeOfSupply: string | null
  exportType?: ExportType | null
  lines: InvoiceLineInput[]
  notes: string
}

/**
 * Edits an unpaid invoice in place: same number and date, amounts and
 * tax worked out again under the current settings (so the title follows
 * them too), PDF redone. A new phone number unlinks the old chat so the
 * next send finds the right one. Paid and cancelled invoices are locked.
 */
export async function editInvoice(
  db: SupabaseClient,
  accountId: string,
  settings: InvoiceSettings,
  invoice: InvoiceRow,
  edit: InvoiceEdit,
): Promise<InvoiceRow> {
  if (invoice.status !== 'unpaid') throw new InvoiceError('Only an unpaid invoice can be edited.')
  if (edit.lines.length === 0) throw new InvoiceError('Add at least one line.')
  const docType = docTypeFor(settings)
  const pos =
    edit.placeOfSupply && isPlaceOfSupply(edit.placeOfSupply)
      ? edit.placeOfSupply
      : defaultPlaceOfSupply(settings.stateCode, edit.customer.gstin)
  const exportType = exportTypeFor(pos, settings.gstRegistered, edit.exportType)
  const totals = computeInvoice(edit.lines, {
    sellerState: settings.stateCode,
    placeOfSupply: pos,
    billOfSupply: docType !== 'tax_invoice',
    zeroRated: exportType === 'lut',
  })
  if (totals.total <= 0) throw new InvoiceError('The invoice total must be more than zero.')

  const digits = (p: string | null) => (p ?? '').replace(/\D/g, '').slice(-10)
  const phoneChanged = digits(edit.customer.phone) !== digits(invoice.customer_phone)
  const gstin = pos === EXPORT_POS ? null : edit.customer.gstin?.trim().toUpperCase() || null
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = {
    doc_type: docType,
    seller: sellerSnapshot(settings),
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
    send_error: null,
    updated_at: now,
    edited_at: now,
  }
  if (phoneChanged) Object.assign(patch, { conversation_id: null, contact_id: null })
  const { data, error } = await db
    .from('invoices')
    .update(patch)
    .eq('id', invoice.id)
    .eq('account_id', accountId)
    .eq('status', 'unpaid')
    .select(INVOICE_COLUMNS)
    .maybeSingle()
  if (error) {
    console.error('[invoices] edit failed:', error)
    throw new InvoiceError(/edited_at|doc_type/.test(error.message) ? 'Run migration 092 in Supabase first.' : 'Could not save the changes.', 500)
  }
  if (!data) throw new InvoiceError('Only an unpaid invoice can be edited.')
  return ensurePdf(db, accountId, data as InvoiceRow, true)
}

/** Text above the "View and pay" button sent after an unpaid invoice. */
export function payButtonText(inv: Pick<InvoiceRow, 'number' | 'total' | 'doc_type'>): string {
  const kind = inv.doc_type === 'bill_of_supply' ? 'bill' : 'invoice'
  return `₹${formatAmount(inv.total)} is due for ${kind} ${inv.number}. Tap below to see it and pay by UPI.`
}

/**
 * Sends the invoice on both channels: the PDF in the WhatsApp chat when a
 * number is connected, and by email when the customer has an email
 * address (migration 109). Never throws: each outcome is kept on the
 * invoice and returned in `delivery`. `whatsapp: false` skips WhatsApp
 * (no chat to send to).
 */
export async function sendInvoice(
  db: SupabaseClient,
  accountId: string,
  invoice: InvoiceRow,
  senderId: string | null = null,
  opts: { whatsapp?: boolean } = {},
): Promise<InvoiceRow> {
  const { emailDocument, hasWhatsApp, skipped } = await import('@/lib/documents/deliver')
  let row = invoice
  let whatsapp: Delivery['whatsapp']
  if (invoice.status === 'cancelled') {
    whatsapp = { status: 'failed', detail: 'A cancelled invoice is not sent.' }
  } else if (opts.whatsapp === false) {
    whatsapp = skipped('no_chat')
  } else if (!(await hasWhatsApp(db, accountId))) {
    whatsapp = skipped('not_connected')
  } else {
    row = await sendInvoiceOnWhatsApp(db, accountId, invoice, senderId)
    whatsapp = row.send_error ? { status: 'failed', detail: row.send_error } : { status: 'sent', detail: null }
  }
  const email =
    invoice.status === 'cancelled'
      ? { status: 'skipped' as const, detail: 'off', to: null }
      : await emailDocument(db, accountId, { kind: 'invoice', id: invoice.id, userId: senderId })
  return {
    ...row,
    ...(email.status === 'sent' ? { email_to: email.to, emailed_at: new Date().toISOString(), email_error: null } : {}),
    ...(email.status === 'failed' ? { email_to: email.to, email_error: email.detail } : {}),
    delivery: { whatsapp, email },
  }
}

/**
 * Sends the PDF in the invoice's chat. Never throws: the outcome is kept
 * on the invoice (sent_at or send_error), because WhatsApp refuses free
 * messages once the 24 hour window has closed.
 */
async function sendInvoiceOnWhatsApp(
  db: SupabaseClient,
  accountId: string,
  invoice: InvoiceRow,
  senderId: string | null = null,
): Promise<InvoiceRow> {
  const now = new Date().toISOString()
  const fail = async (message: string) => {
    await db.from('invoices').update({ send_error: message, updated_at: now }).eq('id', invoice.id)
    return { ...invoice, send_error: message }
  }
  if (invoice.status === 'cancelled') return fail('A cancelled invoice is not sent.')
  if (!invoice.conversation_id) {
    // Typed-in customer: find or start their WhatsApp chat from the number.
    let phone = invoice.customer_phone ?? ''
    if (!phone && invoice.contact_id) {
      const { data } = await db.from('contacts').select('phone').eq('id', invoice.contact_id).maybeSingle()
      phone = (data as { phone?: string | null } | null)?.phone ?? ''
    }
    const e164 = normalizeStorePhone(phone, '91')
    if (!e164) return fail('This invoice has no WhatsApp number to send it to.')
    try {
      const resolved = await resolveConversationByPhone(db, accountId, e164, invoice.customer_name || null)
      await db
        .from('invoices')
        .update({ conversation_id: resolved.conversationId, contact_id: invoice.contact_id ?? resolved.contactId })
        .eq('id', invoice.id)
      invoice = { ...invoice, conversation_id: resolved.conversationId, contact_id: invoice.contact_id ?? resolved.contactId }
    } catch (err) {
      return fail((err instanceof Error ? err.message : 'Could not find the WhatsApp chat.').slice(0, 300))
    }
  }

  try {
    const inv = await ensurePdf(db, accountId, invoice)
    const path = inv.pdf_path!
    // Unpaid: the message also carries the customer's pay page.
    let payLink: string | null = null
    if (inv.status === 'unpaid') {
      try {
        payLink = payPageUrl(await ensurePayToken(db, { id: inv.id, pay_token: null }))
      } catch {
        payLink = null
      }
    }
    const { data: signed, error: signError } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(path, 3600)
    if (signError || !signed?.signedUrl) throw new Error('Could not make a link to the PDF.')

    const sent = await sendMessageToConversation(db, accountId, {
      conversationId: inv.conversation_id!,
      messageType: 'document',
      mediaUrl: signed.signedUrl,
      filename: `${inv.number.replace(/\//g, '-')}.pdf`,
      contentText: invoiceCaption(inv),
      senderId,
    })
    // The chat keeps the members only link, not the expiring one.
    await db.from('messages').update({ media_url: privateFileUrl(path) }).eq('id', sent.messageId)
    // Unpaid: a payment message follows the PDF (a document can't carry
    // buttons): WhatsApp "Review and pay" when payments are set up, else
    // a "View and pay" button, else a plain message with the link.
    if (inv.status === 'unpaid') {
      const body = payButtonText(inv)
      try {
        // WhatsApp payments set up: "Review and pay" inside WhatsApp.
        const asRequest = await sendInvoicePayRequest(
          db,
          { id: inv.id, account_id: accountId, number: inv.number, total: inv.total },
          inv.conversation_id!,
          body,
          senderId,
        ).catch(() => false)
        if (!asRequest) {
          if (!payLink) throw new Error('No pay link.')
          await sendPayButton(db, accountId, inv.conversation_id!, body, payLink, senderId)
        }
      } catch {
        if (payLink) {
          await sendMessageToConversation(db, accountId, {
            conversationId: inv.conversation_id!,
            messageType: 'text',
            contentText: invoiceCaption(inv, payLink),
            senderId,
          }).catch((err) => console.warn('[invoices] pay link not sent:', err instanceof Error ? err.message : err))
        }
      }
    }
    await db.from('invoices').update({ sent_at: now, send_error: null, updated_at: now }).eq('id', inv.id)
    return { ...inv, sent_at: now, send_error: null }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sending failed.'
    console.warn('[invoices] send failed:', message)
    return fail(message.slice(0, 300))
  }
}

// ------------------------------------------------------------
// Paid payments
// ------------------------------------------------------------

/**
 * Runs after a payment becomes paid (webhook, "Check status" or "Mark
 * paid"). Safe to call more than once for the same payment. Never throws.
 */
export async function onPaymentPaid(accountId: string, paymentId: string): Promise<void> {
  try {
    const db = supabaseAdmin()
    const { data: payment } = await db
      .from('payments')
      .select(
        'id, status, items, amount, description, conversation_id, contact_id, method, transaction_id, paid_at, stock_applied, contact:contacts(name, phone)',
      )
      .eq('id', paymentId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!payment || payment.status !== 'paid') return

    // 1. Stock, once.
    if (!payment.stock_applied) {
      const { data: claimed } = await db
        .from('payments')
        .update({ stock_applied: true })
        .eq('id', payment.id)
        .eq('stock_applied', false)
        .select('id')
      if (claimed && claimed.length > 0) {
        const items = (Array.isArray(payment.items) ? payment.items : []) as PaymentItem[]
        for (const it of items) {
          if (typeof it?.catalog_item_id !== 'string') continue
          const { error } = await db.rpc('take_catalog_stock', {
            p_account_id: accountId,
            p_item_id: it.catalog_item_id,
            p_qty: it.quantity,
          })
          if (error) console.warn('[invoices] stock update failed:', error.message)
        }
      }
    }

    // 2. A request sent for an existing invoice (migration 091): that
    //    invoice is now paid; no new invoice is made.
    const { data: link } = await db.from('payments').select('invoice_id').eq('id', payment.id).maybeSingle()
    // A payment asked for with a quotation (or after it was accepted).
    const { quoteForPayment, invoiceFromQuote } = await import('@/lib/quotations/quotes')
    const quote = await quoteForPayment(db, accountId, payment.id)
    if (quote?.status === 'open') {
      // Paying is accepting.
      const now = new Date().toISOString()
      await db.from('quotations').update({ status: 'accepted', accepted_at: now, updated_at: now }).eq('id', quote.id).eq('status', 'open')
      const { syncLater } = await import('@/lib/integrations/document-sync')
      syncLater(db, accountId, { quoteId: quote.id })
    }
    // The team may already have made the quotation's invoice by hand.
    const invoiceId = (link as { invoice_id?: string | null } | null)?.invoice_id ?? quote?.invoice_id
    if (invoiceId) {
      const now = new Date().toISOString()
      const { data: updated } = await db
        .from('invoices')
        .update({
          status: 'paid',
          paid_at: (payment.paid_at as string | null) ?? now,
          payment_method: (payment.method as string | null) || 'whatsapp_pay',
          transaction_id: (payment.transaction_id as string | null) ?? null,
          updated_at: now,
        })
        .eq('id', invoiceId)
        .eq('account_id', accountId)
        .eq('status', 'unpaid')
        .select(INVOICE_COLUMNS)
        .maybeSingle()
      if (updated) {
        await ensurePdf(db, accountId, updated as InvoiceRow, true)
        const { syncLater } = await import('@/lib/integrations/document-sync')
        syncLater(db, accountId, { invoiceId })
        const { autoReceipt } = await import('@/lib/invoices/receipt')
        await autoReceipt(db, accountId, invoiceId)
      }
      return
    }

    // 3. Invoice, if the business wants them sent automatically.
    const settings = await loadInvoiceSettings(db, accountId)
    if (!settings || !settings.autoSend) return

    const paid = {
      method: (payment.method as string | null) ?? null,
      transactionId: (payment.transaction_id as string | null) ?? null,
      paidAt: (payment.paid_at as string | null) ?? new Date().toISOString(),
    }

    // A payment that came from an accepted quotation: the invoice repeats
    // the quotation's own lines and customer details.
    if (quote) {
      const fromQuote = await invoiceFromQuote(db, accountId, settings, quote, { paid, paymentId: payment.id })
      if (!fromQuote.sent_at && !fromQuote.send_error) await sendInvoice(db, accountId, fromQuote)
      const { syncLater } = await import('@/lib/integrations/document-sync')
      syncLater(db, accountId, { invoiceId: fromQuote.id, quoteId: quote.id })
      const { autoReceipt } = await import('@/lib/invoices/receipt')
      await autoReceipt(db, accountId, fromQuote.id)
      return
    }

    const contact =(Array.isArray(payment.contact) ? payment.contact[0] : payment.contact) as
      | { name?: string | null; phone?: string | null }
      | null
    const invoice = await issueInvoice(db, accountId, settings, {
      paymentId: payment.id,
      conversationId: payment.conversation_id,
      contactId: payment.contact_id,
      customer: { name: contact?.name?.trim() || contact?.phone || 'Customer', phone: contact?.phone ?? null },
      fillFromContact: true,
      lines: linesFromPayment(
        { items: payment.items, amount: payment.amount as number, description: payment.description },
        settings,
      ),
      paid,
    })
    if (!invoice.sent_at && !invoice.send_error) await sendInvoice(db, accountId, invoice)
    const { syncLater } = await import('@/lib/integrations/document-sync')
    syncLater(db, accountId, { invoiceId: invoice.id })
    const { autoReceipt } = await import('@/lib/invoices/receipt')
    await autoReceipt(db, accountId, invoice.id)
  } catch (err) {
    console.error('[invoices] onPaymentPaid failed:', err)
  }
}
