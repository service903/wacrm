import { writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { computeInvoice, lineAsInput, type InvoiceLineInput } from './gst'
import { isLineImagePath, ownsLineImage } from './line-image'
import { parseManualInvoice } from './manual'
import { renderInvoicePdf } from './pdf'

const kerala = { sellerState: '32', placeOfSupply: '32', billOfSupply: false }
const one = (over: Partial<InvoiceLineInput>) => computeInvoice([{ name: 'x', quantity: 2, unitPrice: 100000, gstRate: 18, ...over }], kerala).lines[0]
const account = '11111111-2222-3333-4444-555555555555'
const picture = `account-${account}/documents/1-item.png`

/** A plain blue square. */
function png(size = 40): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [30, 110, 200]).flat())])
  const pixels = Buffer.concat(Array.from({ length: size }, () => row))
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]))
}

describe('discount and GST on top', () => {
  it('takes the discount off a GST inclusive price', () => {
    const l = one({ discount: 10 })
    expect(l.total).toBe(180000)
    expect(l.taxable + l.cgst + l.sgst).toBe(180000)
    expect(l.taxable).toBe(152542)
    // The rate shown is before the discount.
    expect(l.unitTaxable).toBe(84746)
  })

  it('adds GST when the price is before tax', () => {
    const l = one({ taxExtra: true, discount: 10 })
    expect(l.taxable).toBe(180000)
    expect(l.cgst + l.sgst).toBe(32400)
    expect(l.total).toBe(212400)
    expect(l.unitTaxable).toBe(100000)
  })

  it('gives the same figures when a line is edited or copied', () => {
    const first = one({ taxExtra: true, discount: 12.5, description: 'Long text', unit: 'box', section: 'Setup' })
    expect(one(lineAsInput(first))).toEqual(first)
  })

  it('still reads a line saved before these details existed', () => {
    expect(lineAsInput({ name: 'Old', hsnSac: null, quantity: 4, gstRate: 18, total: 40000 }).unitPrice).toBe(10000)
  })
})

describe('parsing the new line details', () => {
  const body = (line: Record<string, unknown>) => ({
    customer: { name: 'A' },
    lines: [{ name: 'x', quantity: 1, unitPrice: 100, gstRate: 18, ...line }],
  })

  it('keeps what is filled in and drops what is empty', () => {
    const r = parseManualInvoice(body({ description: ' Two lines\nof text ', unit: 'hour', discount: 5, taxExtra: true, image: picture, section: '' }))
    expect('invoice' in r && r.invoice.lines[0]).toEqual({
      name: 'x', hsnSac: null, quantity: 1, unitPrice: 100, gstRate: 18,
      description: 'Two lines\nof text', unit: 'hour', discount: 5, taxExtra: true, image: picture,
    })
  })

  it('refuses a full discount and a picture from anywhere else', () => {
    expect(parseManualInvoice(body({ discount: 100 }))).toHaveProperty('error')
    expect(parseManualInvoice(body({ image: 'https://example.com/a.png' }))).toHaveProperty('error')
  })

  it('only lets an account use its own pictures', () => {
    expect(ownsLineImage(picture, account)).toBe(true)
    expect(ownsLineImage(picture, '99999999-2222-3333-4444-555555555555')).toBe(false)
    expect(isLineImagePath(`account-${account}/documents/../secret.png`)).toBe(false)
  })
})

describe('a quotation with pictures, descriptions and discounts', () => {
  it('draws the PDF', async () => {
    const totals = computeInvoice(
      [
        { name: 'Water purifier, wall mounted', hsnSac: '842121', quantity: 2, unit: 'piece', unitPrice: 1250000, gstRate: 18, discount: 10, taxExtra: true, image: picture, section: 'Equipment', description: 'Seven stage filter with 8 litre tank.\nOne year warranty on parts and service.\nFree installation within city limits.' },
        { name: 'Annual maintenance', hsnSac: '998719', quantity: 12, unit: 'month', unitPrice: 50000, gstRate: 18, taxExtra: true, section: 'Services' },
        { name: 'Very long description', quantity: 1, unitPrice: 100, gstRate: 18, taxExtra: true, description: Array.from({ length: 70 }, (_, i) => `Point ${i + 1} of the scope`).join('\n') },
      ],
      kerala,
    )
    const bytes = await renderInvoicePdf({
      kind: 'quotation',
      number: 'QT/26-27/0001',
      date: '2026-12-25',
      validUntil: '2027-01-09',
      docType: 'tax_invoice',
      seller: { legalName: 'Sample Traders', tradeName: null, gstRegistered: true, gstin: '32AAAAA0000A1Z5', address: 'MG Road\nKochi', stateCode: '32', phone: null, email: null, bankDetails: 'Bank: Sample Bank', terms: 'Thank you.' },
      customer: { name: 'Anjali Menon', phone: null, gstin: null, address: '' },
      placeOfSupply: '32',
      totals,
      paid: null,
      notes: '',
      cancelled: false,
      images: new Map([[picture, png()]]),
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
    if (process.env.LINES_PDF_OUT) writeFileSync(process.env.LINES_PDF_OUT, bytes)
  })
})
