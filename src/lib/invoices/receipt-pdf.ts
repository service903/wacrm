// Draws a payment receipt. On its own so the mailbox can attach one
// without importing the sending code, which imports the mailbox.

import type { SupabaseClient } from '@supabase/supabase-js'

import { indiaDate } from '@/lib/invoices/gst'
import { InvoiceError, loadLineImages, loadPdfBranding, type InvoiceRow } from '@/lib/invoices/issue'
import { renderInvoicePdf } from '@/lib/invoices/pdf'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

export async function ensureReceiptPdf(db: SupabaseClient, accountId: string, inv: InvoiceRow): Promise<string> {
  if (!inv.receipt_number) throw new InvoiceError('Make the receipt first.')
  // The quotation and proforma this invoice came from, when there was one.
  const { data } = await db
    .from('quotations')
    .select('number, proforma_number')
    .eq('account_id', accountId)
    .eq('invoice_id', inv.id)
    .limit(1)
    .maybeSingle()
  const quote = data as { number?: string; proforma_number?: string | null } | null
  const references: Array<[string, string]> = [['Invoice No.', inv.number]]
  if (quote?.number) references.push(['Quotation ref.', quote.number])
  if (quote?.proforma_number) references.push(['Proforma ref.', quote.proforma_number])

  const { logo, brandColor, signature } = await loadPdfBranding(db, accountId)
  const lines = Array.isArray(inv.items) ? inv.items : []
  const images = await loadLineImages(db, accountId, lines)
  const bytes = await renderInvoicePdf({
    kind: 'receipt',
    number: inv.receipt_number,
    references,
    date: inv.receipt_date ?? indiaDate(),
    docType: inv.doc_type,
    seller: inv.seller,
    customer: { name: inv.customer_name, phone: inv.customer_phone, gstin: inv.customer_gstin, address: inv.customer_address, country: inv.customer_country ?? null },
    placeOfSupply: inv.place_of_supply,
    exportType: inv.export_type ?? null,
    totals: { lines, taxable: inv.taxable, cgst: inv.cgst, sgst: inv.sgst, igst: inv.igst, total: inv.total },
    paid: { method: inv.payment_method, transactionId: inv.transaction_id, paidAt: inv.paid_at },
    notes: '',
    cancelled: false,
    images,
    logo,
    brandColor,
    signature,
  })
  const path = `account-${accountId}/invoices/receipts/${inv.receipt_number.replace(/\//g, '-')}.pdf`
  const { error } = await db.storage
    .from(PRIVATE_FILES_BUCKET)
    .upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (error) throw new Error(`upload failed: ${error.message}`)
  return path
}
