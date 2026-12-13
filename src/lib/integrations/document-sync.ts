/**
 * Invoices and quotations in the business's own Google Sheet and Drive.
 *
 * Each time an invoice or quotation is made or changes (sent, paid,
 * accepted, cancelled...) the CRM sends `invoice.updated` or
 * `quotation.updated` to the connected sheets. The sheet script keeps
 * one row per document number (updating it in place) and saves the PDF
 * in a Drive folder per financial year, replacing the older copy.
 *
 * The PDF travels as a signed download link that works for one hour and
 * goes only to the account's own sheets, like form uploads do.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { after } from 'next/server'

import { PLACES_OF_SUPPLY } from '@/lib/invoices/gst'
import type { InvoiceRow } from '@/lib/invoices/issue'
import { UPLOAD_LINK_SECONDS } from '@/lib/integrations/form-uploads'
import type { QuotationRow } from '@/lib/quotations/quotes'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'

export interface SheetDocument {
  /** Column name -> value, in column order. "Number" is the row's key. */
  row: Record<string, string | number>
  /** Drive folder for the PDF, e.g. "Invoices 26-27". */
  folder: string
  pdf: { file_name: string; download_url: string | null } | null
}

const rupees = (paise: number) => Math.round(paise) / 100

function dmy(iso: string | null | undefined): string {
  if (!iso) return ''
  const day = iso.slice(0, 10)
  const [y, m, d] = day.split('-')
  return y && m && d ? `${d}-${m}-${y}` : ''
}

function stateName(code: string): string {
  const s = PLACES_OF_SUPPLY.find((x) => x.code === code)
  return s ? `${s.name} (${code})` : code
}

const fileName = (number: string) => `${number.replace(/\//g, '-')}.pdf`

const INVOICE_STATUS: Record<string, string> = { paid: 'Paid', unpaid: 'Unpaid', cancelled: 'Cancelled' }

export function invoiceSheetDocument(inv: InvoiceRow, downloadUrl: string | null): SheetDocument {
  return {
    row: {
      Number: inv.number,
      Date: dmy(inv.invoice_date),
      Type: inv.doc_type === 'bill_of_supply' ? 'Bill of Supply' : inv.doc_type === 'invoice' ? 'Invoice' : 'Tax Invoice',
      Customer: inv.customer_name,
      Phone: inv.customer_phone ?? '',
      GSTIN: inv.customer_gstin ?? '',
      'Place of supply': stateName(inv.place_of_supply),
      'Taxable (₹)': rupees(inv.taxable),
      'CGST (₹)': rupees(inv.cgst),
      'SGST (₹)': rupees(inv.sgst),
      'IGST (₹)': rupees(inv.igst),
      'Total (₹)': rupees(inv.total),
      Status: INVOICE_STATUS[inv.status] ?? inv.status,
      'Paid on': dmy(inv.paid_at),
      'Payment method': inv.payment_method ?? '',
      'Sent in chat': inv.sent_at ? 'Yes' : 'No',
    },
    folder: `Invoices ${inv.fy}`,
    pdf: inv.pdf_path ? { file_name: fileName(inv.number), download_url: downloadUrl } : null,
  }
}

export function quotationStatus(q: Pick<QuotationRow, 'status' | 'valid_until' | 'invoice_id'>, today: string): string {
  if (q.invoice_id) return 'Invoiced'
  if (q.status === 'open') return q.valid_until < today ? 'Expired' : 'Open'
  return q.status.charAt(0).toUpperCase() + q.status.slice(1)
}

export function quotationSheetDocument(
  q: QuotationRow,
  downloadUrl: string | null,
  extra: { today: string; invoiceNumber?: string | null },
): SheetDocument {
  return {
    row: {
      Number: q.number,
      Date: dmy(q.quote_date),
      'Valid until': dmy(q.valid_until),
      Customer: q.customer_name,
      Phone: q.customer_phone ?? '',
      GSTIN: q.customer_gstin ?? '',
      'Taxable (₹)': rupees(q.taxable),
      'GST (₹)': rupees(q.cgst + q.sgst + q.igst),
      'Total (₹)': rupees(q.total),
      Status: quotationStatus(q, extra.today),
      'Accepted on': dmy(q.accepted_at),
      Invoice: extra.invoiceNumber ?? '',
      'Sent in chat': q.sent_at ? 'Yes' : 'No',
    },
    folder: `Quotations ${q.fy}`,
    pdf: q.pdf_path ? { file_name: fileName(q.number), download_url: downloadUrl } : null,
  }
}

async function signedPdf(db: SupabaseClient, path: string | null): Promise<string | null> {
  if (!path) return null
  try {
    const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(path, UPLOAD_LINK_SECONDS)
    return !error && data?.signedUrl ? data.signedUrl : null
  } catch {
    return null
  }
}

/** Does any active sheet of this account want this event? Cheap check first. */
async function wanted(db: SupabaseClient, accountId: string, event: string): Promise<boolean> {
  const { count } = await db
    .from('webhook_endpoints')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('is_active', true)
    .contains('events', [event])
  return (count ?? 0) > 0
}

/** Sends the invoice's latest state to the sheets. Never throws. */
export async function syncInvoice(db: SupabaseClient, accountId: string, invoiceId: string): Promise<void> {
  try {
    if (!(await wanted(db, accountId, 'invoice.updated'))) return
    const { INVOICE_COLUMNS } = await import('@/lib/invoices/issue')
    const { data } = await db
      .from('invoices')
      .select(INVOICE_COLUMNS)
      .eq('id', invoiceId)
      .eq('account_id', accountId)
      .maybeSingle()
    const inv = data as InvoiceRow | null
    if (!inv) return
    const doc = invoiceSheetDocument(inv, await signedPdf(db, inv.pdf_path))
    await dispatchWebhookEvent(db, accountId, 'invoice.updated', doc)
  } catch (err) {
    console.warn('[document-sync] invoice failed:', err instanceof Error ? err.message : err)
  }
}

/** Sends the quotation's latest state to the sheets. Never throws. */
export async function syncQuotation(db: SupabaseClient, accountId: string, quoteId: string): Promise<void> {
  try {
    if (!(await wanted(db, accountId, 'quotation.updated'))) return
    const { QUOTE_COLUMNS } = await import('@/lib/quotations/quotes')
    const { indiaDate } = await import('@/lib/invoices/gst')
    const { data } = await db
      .from('quotations')
      .select(QUOTE_COLUMNS)
      .eq('id', quoteId)
      .eq('account_id', accountId)
      .maybeSingle()
    const q = data as QuotationRow | null
    if (!q) return
    let invoiceNumber: string | null = null
    if (q.invoice_id) {
      const { data: inv } = await db.from('invoices').select('number').eq('id', q.invoice_id).maybeSingle()
      invoiceNumber = (inv?.number as string | undefined) ?? null
    }
    const doc = quotationSheetDocument(q, await signedPdf(db, q.pdf_path), { today: indiaDate(), invoiceNumber })
    await dispatchWebhookEvent(db, accountId, 'quotation.updated', doc)
  } catch (err) {
    console.warn('[document-sync] quotation failed:', err instanceof Error ? err.message : err)
  }
}

/**
 * A quotation that was deleted: its sheet row is marked "Deleted" (the
 * row and the Drive copy stay for the owner to remove). Takes the row as
 * it was, since it is gone from the database. Never throws.
 */
export function syncDeletedQuotationLater(db: SupabaseClient, accountId: string, q: QuotationRow) {
  const task = async () => {
    try {
      if (!(await wanted(db, accountId, 'quotation.updated'))) return
      const doc = quotationSheetDocument(q, null, { today: '', invoiceNumber: null })
      doc.row.Status = 'Deleted'
      await dispatchWebhookEvent(db, accountId, 'quotation.updated', doc)
    } catch (err) {
      console.warn('[document-sync] deleted quotation failed:', err instanceof Error ? err.message : err)
    }
  }
  try {
    after(task)
  } catch {
    void task()
  }
}

/**
 * Runs the sync after the response is sent, so a slow Google script
 * never holds up the screen or the WhatsApp webhook.
 */
export function syncLater(db: SupabaseClient, accountId: string, docs: { invoiceId?: string | null; quoteId?: string | null }) {
  const task = async () => {
    if (docs.invoiceId) await syncInvoice(db, accountId, docs.invoiceId)
    if (docs.quoteId) await syncQuotation(db, accountId, docs.quoteId)
  }
  try {
    after(task)
  } catch {
    // Outside a request (scripts, tests): run it without waiting.
    void task()
  }
}
