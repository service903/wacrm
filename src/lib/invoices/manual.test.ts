import { describe, expect, it } from 'vitest'

import { invoicesCsv, parseManualInvoice } from './manual'

const line = { name: 'Fee', quantity: 1, unitPrice: 10000, gstRate: 18 }

describe('parseManualInvoice exports', () => {
  it('needs a country for a customer outside India and drops any GSTIN', () => {
    expect(parseManualInvoice({ customer: { name: 'Acme LLC' }, placeOfSupply: '96', lines: [line] })).toEqual({
      error: "Enter the customer's country.",
    })
    const ok = parseManualInvoice({
      customer: { name: 'Acme LLC', gstin: '32AAAAA0000A1Z5', country: 'Oman' },
      placeOfSupply: '96',
      lines: [line],
    })
    if ('error' in ok) throw new Error(ok.error)
    expect(ok.invoice.customer.gstin).toBeNull()
    expect(ok.invoice.customer.country).toBe('Oman')
    expect(ok.invoice.exportType).toBe('lut')
  })

  it('keeps IGST when asked and ignores export fields in India', () => {
    const igst = parseManualInvoice({ customer: { name: 'A', country: 'UAE' }, placeOfSupply: '96', exportType: 'igst', lines: [line] })
    if ('error' in igst) throw new Error(igst.error)
    expect(igst.invoice.exportType).toBe('igst')
    const local = parseManualInvoice({ customer: { name: 'B', country: 'UAE' }, placeOfSupply: '32', exportType: 'igst', lines: [line] })
    if ('error' in local) throw new Error(local.error)
    expect(local.invoice.exportType).toBeNull()
    expect(local.invoice.customer.country).toBeNull()
  })

  it('shows the export type and country in the CSV', () => {
    const csv = invoicesCsv([
      {
        number: 'INV/26-27/0009', invoice_date: '2026-12-13', doc_type: 'tax_invoice', status: 'unpaid', customer_name: 'Acme LLC',
        customer_phone: null, customer_gstin: null, place_of_supply: '96', export_type: 'lut', customer_country: 'Oman',
        taxable: 10000, cgst: 0, sgst: 0, igst: 0, total: 10000, payment_method: null, transaction_id: null,
      },
    ])
    expect(csv).toContain('Export under LUT,Oman,100.00')
  })
})
