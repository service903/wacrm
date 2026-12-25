import { writeFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { computeInvoice } from './gst'
import { renderInvoicePdf } from './pdf'
import { receiptBlock, receiptCaption } from './receipt'

describe('payment receipts', () => {
  it('only come with a paid invoice', () => {
    expect(receiptBlock({ status: 'paid' })).toBeNull()
    expect(receiptBlock({ status: 'unpaid' })).toBeTruthy()
    expect(receiptBlock({ status: 'cancelled' })).toBeTruthy()
  })

  it('quotes the references', () => {
    const text = receiptCaption({ receipt_number: 'RC/26-27/0001', number: 'INV/26-27/0009', total: 1180000, transaction_id: 'T123' })
    for (const part of ['₹11,800.00', 'RC/26-27/0001', 'INV/26-27/0009', 'T123']) expect(text).toContain(part)
  })

  it('draws the PDF', async () => {
    const totals = computeInvoice([{ name: 'Trademark filing', hsnSac: '998213', quantity: 1, unitPrice: 1180000, gstRate: 18 }], {
      sellerState: '32',
      placeOfSupply: '32',
      billOfSupply: false,
    })
    const bytes = await renderInvoicePdf({
      kind: 'receipt',
      number: 'RC/26-27/0001',
      references: [['Invoice No.', 'INV/26-27/0009'], ['Quotation ref.', 'QT/26-27/0007'], ['Proforma ref.', 'PI/26-27/0001']],
      date: '2026-12-25',
      docType: 'tax_invoice',
      seller: { legalName: 'Sample Traders', tradeName: null, gstRegistered: true, gstin: '32AAAAA0000A1Z5', address: 'MG Road\nKochi', stateCode: '32', phone: null, email: null, bankDetails: 'Bank: Sample Bank', terms: 'Thank you.' },
      customer: { name: 'Anjali Menon', phone: null, gstin: null, address: '' },
      placeOfSupply: '32',
      totals,
      paid: { method: 'upi', transactionId: 'T2612251234', paidAt: '2026-12-25T08:00:00Z' },
      notes: '',
      cancelled: false,
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
    if (process.env.RECEIPT_PDF_OUT) writeFileSync(process.env.RECEIPT_PDF_OUT, bytes)
  })
})
