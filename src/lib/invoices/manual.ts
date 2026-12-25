// Checks a hand made invoice (Invoices page > New invoice) and builds
// the CSV export. Pure, so it is easy to test.

import { isLineImagePath, LINE_DESCRIPTION_MAX } from '@/lib/invoices/line-image'
import { EXPORT_POS, lineDetails, isPlaceOfSupply, isValidGstin, type ExportType, type InvoiceLineInput } from '@/lib/invoices/gst'

export const MANUAL_MAX_LINES = 50
const MAX_PAISE = 50_000_000_00 // Rs 5 crore a line

export interface ManualInvoice {
  conversationId: string | null
  /** A saved contact chosen in the form, when there is no chat. */
  contactId: string | null
  customer: { name: string; phone: string | null; gstin: string | null; address: string; country: string | null }
  placeOfSupply: string | null
  /** Customers outside India only. */
  exportType: ExportType | null
  lines: InvoiceLineInput[]
  paid: boolean
  method: string | null
  notes: string
  send: boolean
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function parseManualInvoice(body: Record<string, unknown>): { invoice: ManualInvoice } | { error: string } {
  const c = (body.customer ?? {}) as Record<string, unknown>
  const name = str(c.name, 120)
  if (!name) return { error: "Enter the customer's name." }
  const pos = str(body.placeOfSupply, 2)
  if (pos && !isPlaceOfSupply(pos)) return { error: 'Choose a valid place of supply.' }
  const abroad = pos === EXPORT_POS
  // A customer outside India has no GSTIN; whatever was typed is dropped.
  const gstin = abroad ? '' : str(c.gstin, 15).toUpperCase()
  if (gstin && !isValidGstin(gstin)) return { error: "The customer's GSTIN is not valid." }
  const country = abroad ? str(c.country, 60) : ''
  if (abroad && !country) return { error: "Enter the customer's country." }

  const raw = Array.isArray(body.lines) ? body.lines : []
  if (raw.length === 0) return { error: 'Add at least one line.' }
  if (raw.length > MANUAL_MAX_LINES) return { error: `Up to ${MANUAL_MAX_LINES} lines.` }
  const lines: InvoiceLineInput[] = []
  for (const [i, r] of raw.entries()) {
    const l = (r ?? {}) as Record<string, unknown>
    const lineName = str(l.name, 200)
    const quantity = Number(l.quantity)
    const unitPrice = Number(l.unitPrice)
    const gstRate = Number(l.gstRate ?? 0)
    const hsn = str(l.hsnSac, 8)
    const n = i + 1
    if (!lineName) return { error: `Line ${n}: enter a description.` }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) return { error: `Line ${n}: quantity must be a whole number.` }
    if (!Number.isInteger(unitPrice) || unitPrice < 1 || unitPrice > MAX_PAISE) return { error: `Line ${n}: enter a price.` }
    if (!Number.isFinite(gstRate) || gstRate < 0 || gstRate > 40) return { error: `Line ${n}: GST must be between 0 and 40.` }
    if (hsn && !/^[0-9]{4,8}$/.test(hsn)) return { error: `Line ${n}: HSN/SAC is 4 to 8 digits.` }
    const discount = Math.round(Number(l.discount ?? 0) * 100) / 100
    if (!Number.isFinite(discount) || discount < 0 || discount > 99.99) return { error: `Line ${n}: discount must be between 0 and 99.99.` }
    const image = str(l.image, 300)
    if (image && !isLineImagePath(image)) return { error: `Line ${n}: add the picture again.` }
    lines.push({
      name: lineName,
      hsnSac: hsn || null,
      quantity,
      unitPrice,
      gstRate,
      ...lineDetails({
        description: str(l.description, LINE_DESCRIPTION_MAX),
        unit: str(l.unit, 20),
        discount,
        taxExtra: l.taxExtra === true,
        image,
        section: str(l.section, 80),
      }),
    })
  }

  return {
    invoice: {
      conversationId: typeof body.conversationId === 'string' && body.conversationId ? body.conversationId : null,
      contactId: typeof body.contactId === 'string' && UUID_RE.test(body.contactId) ? body.contactId : null,
      customer: { name, phone: str(c.phone, 30) || null, gstin: gstin || null, address: str(c.address, 400), country: country || null },
      placeOfSupply: pos || null,
      exportType: abroad ? (body.exportType === 'igst' ? 'igst' : 'lut') : null,
      lines,
      paid: body.paid === true,
      method: str(body.method, 30) || null,
      notes: str(body.notes, 600),
      send: body.send === true,
    },
  }
}

// ------------------------------------------------------------
// CSV export (for the accountant)
// ------------------------------------------------------------

/** Quotes a cell, and stops spreadsheet formulas sneaking in through names. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v)
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const rupees = (paise: number) => (paise / 100).toFixed(2)

export interface CsvInvoice {
  number: string
  invoice_date: string
  doc_type: string
  status: string
  customer_name: string
  customer_phone: string | null
  customer_gstin: string | null
  place_of_supply: string
  export_type?: 'lut' | 'igst' | null
  customer_country?: string | null
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  payment_method: string | null
  transaction_id: string | null
}

export function invoicesCsv(rows: CsvInvoice[]): string {
  const head = [
    'Invoice No', 'Date', 'Type', 'Status', 'Customer', 'Phone', 'Customer GSTIN', 'Place of supply', 'Export', 'Country',
    'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Paid by', 'Transaction ID',
  ]
  const body = rows.map((r) =>
    [
      r.number,
      r.invoice_date,
      r.doc_type === 'bill_of_supply' ? 'Bill of Supply' : r.doc_type === 'invoice' ? 'Invoice' : 'Tax Invoice',
      r.status,
      r.customer_name,
      r.customer_phone,
      r.customer_gstin,
      r.place_of_supply,
      r.export_type === 'lut' ? 'Export under LUT' : r.export_type === 'igst' ? 'Export with IGST' : '',
      r.customer_country ?? '',
      rupees(r.taxable),
      rupees(r.cgst),
      rupees(r.sgst),
      rupees(r.igst),
      rupees(r.total),
      r.payment_method,
      r.transaction_id,
    ]
      .map(csvCell)
      .join(','),
  )
  return [head.join(','), ...body].join('\r\n') + '\r\n'
}
