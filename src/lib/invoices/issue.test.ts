import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: vi.fn() }))
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: vi.fn() }))

import { defaultPlaceOfSupply, invoiceCaption, invoicePdfPath, linesFromPayment } from './issue'

const defaults = { defaultGstRate: 18, defaultHsnSac: '998231' }

describe('linesFromPayment', () => {
  it('keeps catalog GST and uses the defaults for other lines', () => {
    const lines = linesFromPayment(
      {
        items: [
          { name: 'Saree', amount: 105000, quantity: 2, catalog_item_id: 'c1', gst_rate: 5, hsn_sac: '5007' },
          { name: 'Stitching', amount: 50000, quantity: 1 },
        ],
        amount: 260000,
        description: null,
      },
      defaults,
    )
    expect(lines).toEqual([
      { name: 'Saree', hsnSac: '5007', quantity: 2, unitPrice: 105000, gstRate: 5 },
      { name: 'Stitching', hsnSac: '998231', quantity: 1, unitPrice: 50000, gstRate: 18 },
    ])
  })

  it('makes one line when items are missing or do not add up', () => {
    expect(linesFromPayment({ items: [], amount: 250000, description: 'Consultation' }, defaults)).toEqual([
      { name: 'Consultation', hsnSac: '998231', quantity: 1, unitPrice: 250000, gstRate: 18 },
    ])
    const odd = linesFromPayment({ items: [{ name: 'x', amount: 100, quantity: 1 }], amount: 500, description: null }, defaults)
    expect(odd).toHaveLength(1)
    expect(odd[0]).toMatchObject({ name: 'Payment', unitPrice: 500 })
  })
})

describe('helpers', () => {
  it('takes the place of supply from a valid GSTIN', () => {
    expect(defaultPlaceOfSupply('32', '27AAPFU0939F1ZV')).toBe('27')
    expect(defaultPlaceOfSupply('32', '27AAPFU0939F1ZW')).toBe('32')
    expect(defaultPlaceOfSupply('32', null)).toBe('32')
  })

  it('names the PDF and the caption', () => {
    expect(invoicePdfPath('a1', { fy: '26-27', number: 'INV/26-27/0007' })).toBe('account-a1/invoices/26-27/INV-26-27-0007.pdf')
    expect(invoiceCaption({ number: 'INV/26-27/0007', total: 1949900, doc_type: 'tax_invoice' })).toBe(
      'Invoice INV/26-27/0007 for ₹19,499.00. Thank you!',
    )
  })

  it('adds the pay page for an unpaid invoice', () => {
    expect(
      invoiceCaption({ number: 'INV/26-27/0007', total: 1949900, doc_type: 'tax_invoice' }, 'https://crm.lglright.com/pay/abc'),
    ).toBe('Invoice INV/26-27/0007 for ₹19,499.00.\n\nView and pay by UPI: https://crm.lglright.com/pay/abc\n\nThank you!')
  })
})

describe('parseSettings', () => {
  it('lets a registered business leave the GSTIN empty for now', async () => {
    const { parseSettings } = await import('./settings')
    const base = { legalName: 'Legalright', stateCode: '32', gstRegistered: true }
    const empty = parseSettings({ ...base, gstin: '' })
    expect('row' in empty && empty.row.gstin).toBe(null)
    expect(parseSettings({ ...base, gstin: '32ABC' })).toEqual({ error: 'Enter a valid 15 character GSTIN.' })
    expect(parseSettings({ ...base, gstin: '27AAPFU0939F1ZV' })).toEqual({
      error: 'The GSTIN does not belong to the state you chose.',
    })
  })
})

describe('pay button text', () => {
  it('names the amount and invoice without a link', async () => {
    const { payButtonText } = await import('./issue')
    const text = payButtonText({ number: 'INV/26-27/0006', total: 300000, doc_type: 'tax_invoice' })
    expect(text).toBe('₹3,000.00 is due for invoice INV/26-27/0006. Tap below to see it and pay by UPI.')
    expect(text).not.toContain('http')
  })
})

describe('document titles', () => {
  it('follows GST registration and the chosen title', async () => {
    const { docTypeFor, docTitle } = await import('./issue')
    expect(docTypeFor({ gstRegistered: true, untaxedTitle: 'invoice' })).toBe('tax_invoice')
    expect(docTypeFor({ gstRegistered: false, untaxedTitle: 'invoice' })).toBe('invoice')
    expect(docTypeFor({ gstRegistered: false, untaxedTitle: 'bill_of_supply' })).toBe('bill_of_supply')
    expect(docTitle('invoice')).toBe('INVOICE')
    expect(docTitle('tax_invoice')).toBe('TAX INVOICE')
  })
})
