import { describe, expect, it } from 'vitest'

import {
  amountInWords,
  computeInvoice,
  financialYear,
  formatAmount,
  indiaDate,
  invoiceNumber,
  isValidGstin,
  numberToIndianWords,
  stateName,
} from './gst'

describe('financial year and numbers', () => {
  it('starts the year on 1 April', () => {
    expect(financialYear('2026-12-05')).toBe('26-27')
    expect(financialYear('2027-03-31')).toBe('26-27')
    expect(financialYear('2027-04-01')).toBe('27-28')
    expect(financialYear('2099-06-01')).toBe('99-00')
  })
  it('uses the date in India', () => {
    expect(indiaDate(new Date('2026-03-31T19:00:00Z'))).toBe('2026-04-01')
  })
  it('keeps numbers within 16 characters', () => {
    expect(invoiceNumber('INV', '26-27', 1)).toBe('INV/26-27/0001')
    expect(invoiceNumber('LRBC', '26-27', 12345)).toHaveLength(16)
  })
})

describe('GSTIN', () => {
  it('checks format, state and checksum', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true)
    expect(isValidGstin('27aapfu0939f1zv')).toBe(true)
    expect(isValidGstin('27AAPFU0939F1ZW')).toBe(false)
    expect(isValidGstin('99AAPFU0939F1ZV')).toBe(false)
    expect(isValidGstin('27AAPFU0939F1Z')).toBe(false)
  })
  it('names states', () => {
    expect(stateName('32')).toBe('Kerala')
    expect(stateName('00')).toBe('')
  })
})

describe('computeInvoice', () => {
  const kerala = { sellerState: '32', placeOfSupply: '32', billOfSupply: false }

  it('splits CGST and SGST within the state', () => {
    const r = computeInvoice([{ name: 'GST registration', quantity: 1, unitPrice: 118000, gstRate: 18 }], kerala)
    expect(r).toMatchObject({ taxable: 100000, cgst: 9000, sgst: 9000, igst: 0, total: 118000 })
  })

  it('charges IGST for another state', () => {
    const r = computeInvoice([{ name: 'x', quantity: 2, unitPrice: 59000, gstRate: 18 }], {
      ...kerala,
      placeOfSupply: '29',
    })
    expect(r).toMatchObject({ taxable: 100000, cgst: 0, sgst: 0, igst: 18000, total: 118000 })
    expect(r.lines[0].unitTaxable).toBe(50000)
  })

  it('always adds up to what was paid', () => {
    const r = computeInvoice(
      [
        { name: 'a', quantity: 3, unitPrice: 9999, gstRate: 5 },
        { name: 'b', quantity: 1, unitPrice: 250001, gstRate: 18 },
        { name: 'c', quantity: 1, unitPrice: 777, gstRate: 0 },
      ],
      kerala,
    )
    expect(r.total).toBe(9999 * 3 + 250001 + 777)
    expect(r.taxable + r.cgst + r.sgst + r.igst).toBe(r.total)
    for (const l of r.lines) expect(l.taxable + l.cgst + l.sgst + l.igst).toBe(l.total)
  })

  it('has no tax on a Bill of Supply', () => {
    const r = computeInvoice([{ name: 'x', quantity: 1, unitPrice: 250000, gstRate: 18 }], {
      ...kerala,
      billOfSupply: true,
    })
    expect(r).toMatchObject({ taxable: 250000, cgst: 0, sgst: 0, igst: 0, total: 250000 })
    expect(r.lines[0].gstRate).toBe(0)
  })
})

describe('amounts in words', () => {
  it('uses lakh and crore', () => {
    expect(numberToIndianWords(0)).toBe('Zero')
    expect(numberToIndianWords(2500)).toBe('Two Thousand Five Hundred')
    expect(numberToIndianWords(1_50_000)).toBe('One Lakh Fifty Thousand')
    expect(numberToIndianWords(12_34_56_789)).toBe(
      'Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine',
    )
  })
  it('adds paise', () => {
    expect(amountInWords(250000)).toBe('Rupees Two Thousand Five Hundred Only')
    expect(amountInWords(250050)).toBe('Rupees Two Thousand Five Hundred and Fifty Paise Only')
  })
  it('formats amounts', () => {
    expect(formatAmount(12345678)).toBe('1,23,456.78')
  })
})

describe('exports (place of supply 96)', () => {
  const lines = [{ name: 'Recruitment fee', hsnSac: '998512', quantity: 2, unitPrice: 2_950_000, gstRate: 18 }]

  it('knows the export place of supply', async () => {
    const g = await import('./gst')
    expect(g.isPlaceOfSupply('96')).toBe(true)
    expect(g.isPlaceOfSupply('32')).toBe(true)
    expect(g.isPlaceOfSupply('99')).toBe(false)
    expect(g.isStateCode('96')).toBe(false)
    expect(g.stateName('96')).toBe('Outside India')
  })

  it('picks the export type only for registered sellers abroad', async () => {
    const { exportTypeFor } = await import('./gst')
    expect(exportTypeFor('96', true, undefined)).toBe('lut')
    expect(exportTypeFor('96', true, 'igst')).toBe('igst')
    expect(exportTypeFor('96', false, 'igst')).toBeNull()
    expect(exportTypeFor('32', true, 'lut')).toBeNull()
  })

  it('charges no GST under LUT: the price is the full amount', async () => {
    const { computeInvoice } = await import('./gst')
    const t = computeInvoice(lines, { sellerState: '32', placeOfSupply: '96', billOfSupply: false, zeroRated: true })
    expect(t.total).toBe(5_900_000)
    expect(t.taxable).toBe(5_900_000)
    expect(t.igst + t.cgst + t.sgst).toBe(0)
    expect(t.lines[0].gstRate).toBe(0)
  })

  it('charges IGST when exporting with IGST', async () => {
    const { computeInvoice } = await import('./gst')
    const t = computeInvoice(lines, { sellerState: '32', placeOfSupply: '96', billOfSupply: false })
    expect(t.total).toBe(5_900_000)
    expect(t.taxable).toBe(5_000_000)
    expect(t.igst).toBe(900_000)
    expect(t.cgst + t.sgst).toBe(0)
  })

  it('prints the declaration GST law asks for', async () => {
    const { exportDeclaration } = await import('./gst')
    expect(exportDeclaration('lut', 'AD3203260012345')).toBe(
      'Supply meant for export under Letter of Undertaking (LUT AD3203260012345) without payment of IGST.',
    )
    expect(exportDeclaration('lut', null)).toBe('Supply meant for export under Letter of Undertaking without payment of IGST.')
    expect(exportDeclaration('igst')).toBe('Supply meant for export on payment of IGST.')
    expect(exportDeclaration(null)).toBe('')
  })
})
