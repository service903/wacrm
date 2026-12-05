import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))

import { computeInvoice } from '@/lib/invoices/gst'
import { renderInvoicePdf } from '@/lib/invoices/pdf'

import {
  addDays,
  isExpired,
  parseQuoteReplyId,
  paymentItemsForQuote,
  quoteButtons,
  quoteLinesAsInputs,
  quoteReplyId,
} from './quotes'

const ID = '0b6f6a52-5d0e-4c55-9a4f-2f4f0f7c1a10'

describe('reply ids', () => {
  it('round trips accept and ask', () => {
    expect(parseQuoteReplyId(quoteReplyId.accept(ID))).toEqual({ action: 'accept', quoteId: ID })
    expect(parseQuoteReplyId(quoteReplyId.ask(ID))).toEqual({ action: 'ask', quoteId: ID })
  })
  it('rejects anything else', () => {
    expect(parseQuoteReplyId('cat:buy:' + ID)).toBeNull()
    expect(parseQuoteReplyId('qt:acc:not-a-uuid')).toBeNull()
    expect(parseQuoteReplyId(null)).toBeNull()
  })
  it('fits WhatsApp button limits', () => {
    const p = quoteButtons({ id: ID, number: 'QT/26-27/0001', total: 1770000, valid_until: '2026-12-20' })
    expect(p.buttons).toHaveLength(2)
    for (const b of p.buttons) {
      expect(b.title.length).toBeLessThanOrEqual(20)
      expect(b.id.length).toBeLessThanOrEqual(256)
    }
    expect(p.body).toContain('20-12-2026')
  })
})

describe('dates', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-25', 15)).toBe('2027-01-09')
    expect(addDays('2027-02-20', 10)).toBe('2027-03-02')
  })
  it('expires only open quotes after the last valid day', () => {
    expect(isExpired({ status: 'open', valid_until: '2026-12-05' }, '2026-12-05')).toBe(false)
    expect(isExpired({ status: 'open', valid_until: '2026-12-04' }, '2026-12-05')).toBe(true)
    expect(isExpired({ status: 'accepted', valid_until: '2026-12-01' }, '2026-12-05')).toBe(false)
  })
})

describe('lines', () => {
  const totals = computeInvoice(
    [
      { name: 'Company registration', hsnSac: '998231', quantity: 1, unitPrice: 1499900, gstRate: 18 },
      { name: 'GST returns', hsnSac: '998231', quantity: 3, unitPrice: 225000, gstRate: 18 },
    ],
    { sellerState: '32', placeOfSupply: '32', billOfSupply: false },
  )

  it('gives the invoice the same total as the quotation', () => {
    const again = computeInvoice(quoteLinesAsInputs(totals.lines), {
      sellerState: '32',
      placeOfSupply: '32',
      billOfSupply: false,
    })
    expect(again.total).toBe(totals.total)
  })

  it('makes payment lines that add up to the quotation', () => {
    const items = paymentItemsForQuote({ number: 'QT/26-27/0001', items: totals.lines, total: totals.total })
    const sum = items.reduce((s, i) => s + i.amount * i.quantity, 0)
    expect(sum).toBe(totals.total)
  })

  it('falls back to one line when there are too many', () => {
    const many = computeInvoice(
      Array.from({ length: 12 }, (_, i) => ({ name: `Item ${i}`, quantity: 1, unitPrice: 10000, gstRate: 0 })),
      { sellerState: '32', placeOfSupply: '32', billOfSupply: true },
    )
    const items = paymentItemsForQuote({ number: 'QT/26-27/0002', items: many.lines, total: many.total })
    expect(items).toEqual([{ name: 'Quotation QT/26-27/0002', amount: many.total, quantity: 1 }])
  })
})

describe('quotation PDF', () => {
  it('renders', async () => {
    const totals = computeInvoice([{ name: 'Trademark filing', quantity: 1, unitPrice: 650000, gstRate: 18 }], {
      sellerState: '32',
      placeOfSupply: '32',
      billOfSupply: false,
    })
    const bytes = await renderInvoicePdf({
      kind: 'quotation',
      number: 'QT/26-27/0001',
      date: '2026-12-05',
      validUntil: '2026-12-20',
      docType: 'tax_invoice',
      seller: {
        legalName: 'Sample Business',
        tradeName: null,
        gstRegistered: true,
        gstin: '32AAAAA0000A1Z5',
        address: 'Kochi',
        stateCode: '32',
        phone: null,
        email: null,
        bankDetails: '',
        terms: '',
      },
      customer: { name: 'Anjali', phone: null, gstin: null, address: '' },
      placeOfSupply: '32',
      totals,
      paid: null,
      notes: '',
      cancelled: false,
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
    if (process.env.INVOICE_PDF_OUT) {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(process.env.INVOICE_PDF_OUT.replace('.pdf', '-quote.pdf'), bytes)
    }
  })
})
