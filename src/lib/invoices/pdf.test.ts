import { readFileSync, writeFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { computeInvoice } from './gst'
import { cleanText, displayPhone, sellerStateLine, renderInvoicePdf, type InvoicePdfInput } from './pdf'

function sample(over: Partial<InvoicePdfInput> = {}): InvoicePdfInput {
  const totals = computeInvoice(
    [
      { name: 'Private limited company registration with all filings and DSC for two directors', hsnSac: '998231', quantity: 1, unitPrice: 1499900, gstRate: 18 },
      { name: 'GST returns, November', hsnSac: '998231', quantity: 2, unitPrice: 225000, gstRate: 18 },
    ],
    { sellerState: '32', placeOfSupply: '32', billOfSupply: false },
  )
  return {
    number: 'INV/26-27/0001',
    date: '2026-12-05',
    docType: 'tax_invoice',
    seller: {
      legalName: 'Sample Business Consultancy',
      tradeName: null,
      gstRegistered: true,
      gstin: '32AAAAA0000A1Z5',
      address: 'First Floor, Sample Building, MG Road\nKochi, Kerala 682016',
      stateCode: '32',
      phone: '+91 90000 00000',
      email: 'hello@example.com',
      bankDetails: 'Bank: Sample Bank, A/c 000000000000, IFSC SAMP0000001',
      terms: 'Thank you for your business.',
    },
    customer: { name: 'Anjali Menon', phone: '+91 98765 43210', gstin: null, address: '' },
    placeOfSupply: '32',
    totals,
    paid: { method: 'upi', transactionId: 'T2612051234', paidAt: '2026-12-05T08:23:00Z' },
    notes: '',
    cancelled: false,
    ...over,
  }
}

describe('renderInvoicePdf', () => {
  it('makes a PDF with the rupee font embedded', async () => {
    const signature = process.env.INVOICE_SIGNATURE ? new Uint8Array(readFileSync(process.env.INVOICE_SIGNATURE)) : null
    const bytes = await renderInvoicePdf({ ...sample(), signature })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
    expect(bytes.length).toBeLessThan(200_000)
    if (process.env.INVOICE_PDF_OUT) writeFileSync(process.env.INVOICE_PDF_OUT, bytes)
  })

  it('makes a Bill of Supply and long invoices', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => ({ name: `Item ${i + 1}`, quantity: 1, unitPrice: 10000, gstRate: 0 }))
    const totals = computeInvoice(lines, { sellerState: '32', placeOfSupply: '29', billOfSupply: true })
    const bytes = await renderInvoicePdf(sample({ docType: 'bill_of_supply', totals, paid: null }))
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
    if (process.env.INVOICE_PDF_OUT) writeFileSync(process.env.INVOICE_PDF_OUT.replace('.pdf', '-bos.pdf'), bytes)
  })

  it('copes with emoji and other scripts', async () => {
    const base = sample()
    const bytes = await renderInvoicePdf({
      ...base,
      customer: { ...base.customer, name: 'Anjali 🙏🏽 അഞ്ജലി', address: 'Café Road Kochi' },
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
  })
})

describe('cleanText', () => {
  it('drops emoji and marks missing letters', async () => {
    const { PDFDocument } = await import('pdf-lib')
    const fontkit = (await import('@pdf-lib/fontkit')).default
    const { readFileSync } = await import('node:fs')
    const doc = await PDFDocument.create()
    doc.registerFontkit(fontkit)
    const font = await doc.embedFont(readFileSync('src/lib/invoices/fonts/NotoSans-Regular.ttf'))
    expect(cleanText('Paid ₹500 👍🏽 Café', font)).toBe('Paid ₹500 Café')
    expect(cleanText('അ x', font)).toBe('? x')
  })
})

describe('displayPhone', () => {
  it('writes Indian mobiles as +91', () => {
    expect(displayPhone('09526015891')).toBe('+91 9526015891')
    expect(displayPhone('9526015891')).toBe('+91 9526015891')
    expect(displayPhone('+91 95260 15891')).toBe('+91 9526015891')
    expect(displayPhone('0484 2345678')).toBe('0484 2345678')
  })
})

describe('signature', () => {
  it('skips an image it cannot read without failing', async () => {
    const bytes = await renderInvoicePdf({ ...sample(), signature: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
  })
})

describe('cancelled', () => {
  it('draws the CANCELLED ribbon', async () => {
    const bytes = await renderInvoicePdf({ ...sample(), cancelled: true })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
    if (process.env.INVOICE_PDF_OUT) writeFileSync(process.env.INVOICE_PDF_OUT.replace('.pdf', '-cancelled.pdf'), bytes)
  })
})

describe('sellerStateLine', () => {
  it('writes the state name', () => {
    expect(sellerStateLine('32')).toBe('Kerala State')
    expect(sellerStateLine('07')).toBe('Delhi')
    expect(sellerStateLine('00')).toBe('')
  })
})

describe('export invoice PDF', () => {
  it('renders an export under LUT with the country and declaration', async () => {
    const totals = computeInvoice(
      [{ name: 'Recruitment fee per placement', hsnSac: '998512', quantity: 3, unitPrice: 2_500_000, gstRate: 18 }],
      { sellerState: '32', placeOfSupply: '96', billOfSupply: false, zeroRated: true },
    )
    const base = sample()
    const bytes = await renderInvoicePdf({
      ...base,
      seller: { ...base.seller, lutArn: 'AD3203260012345' },
      customer: { name: 'Emirates Build LLC', phone: null, gstin: null, address: 'Al Quoz, Dubai', country: 'United Arab Emirates' },
      placeOfSupply: '96',
      exportType: 'lut',
      totals,
      paid: null,
    })
    expect(bytes.byteLength).toBeGreaterThan(1000)
    if (process.env.INVOICE_PDF_OUT) writeFileSync(process.env.INVOICE_PDF_OUT.replace(/\.pdf$/, '-export.pdf'), bytes)
  })
})
