import { writeFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { computeInvoice } from '@/lib/invoices/gst'
import { renderInvoicePdf } from '@/lib/invoices/pdf'

import { proformaCaption, proformaPayText } from './proforma'
import { proformaBlock } from './quotes'

const open = { status: 'open' as const, valid_until: '2999-01-01', invoice_id: null }

describe('who can have a proforma', () => {
  it('allows open and accepted quotations', () => {
    expect(proformaBlock(open)).toBeNull()
    // Accepted is when a customer most often asks, even after the last valid day.
    expect(proformaBlock({ status: 'accepted', valid_until: '2000-01-01', invoice_id: null })).toBeNull()
  })

  it('refuses invoiced, cancelled, declined and expired ones', () => {
    expect(proformaBlock({ ...open, invoice_id: 'x' })).toBeTruthy()
    expect(proformaBlock({ ...open, status: 'cancelled' })).toBeTruthy()
    expect(proformaBlock({ ...open, status: 'declined' })).toBeTruthy()
    expect(proformaBlock({ ...open, valid_until: '2000-01-01' })).toBeTruthy()
  })
})

describe('proforma wording and PDF', () => {
  const q = { proforma_number: 'PI/26-27/0001', total: 1180000 }

  it('names the proforma and the amount', () => {
    expect(proformaCaption(q)).toBe('Proforma invoice PI/26-27/0001 for ₹11,800.00.')
    expect(proformaPayText(q)).toContain('*PI/26-27/0001*')
  })

  it('draws the PDF', async () => {
    const totals = computeInvoice([{ name: 'Trademark filing', hsnSac: '998213', quantity: 1, unitPrice: 1180000, gstRate: 18 }], {
      sellerState: '32',
      placeOfSupply: '32',
      billOfSupply: false,
    })
    const bytes = await renderInvoicePdf({
      kind: 'proforma',
      number: q.proforma_number,
      reference: 'QT/26-27/0007',
      date: '2026-12-25',
      validUntil: '2027-01-09',
      docType: 'tax_invoice',
      seller: { legalName: 'Sample Business Consultancy Private Limited', tradeName: null, gstRegistered: true, gstin: '32AAAAA0000A1Z5', address: 'MG Road\nKochi', stateCode: '32', phone: null, email: null, bankDetails: 'Bank: Sample Bank, A/c 000000000000', terms: 'Thank you.' },
      customer: { name: 'Anjali Menon', phone: null, gstin: null, address: '' },
      placeOfSupply: '32',
      totals,
      paid: null,
      notes: '',
      cancelled: false,
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
    if (process.env.PROFORMA_PDF_OUT) writeFileSync(process.env.PROFORMA_PDF_OUT, bytes)
  })
})
