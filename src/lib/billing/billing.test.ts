import { describe, expect, it } from 'vitest'

import { addMonths, amountFor, extendAccess, parseClaim, upiPayLink } from './billing'

const NOW = Date.parse('2026-12-05T06:30:00Z') // 12:00 in India

describe('addMonths', () => {
  it('keeps the day, clamping short months', () => {
    expect(addMonths('2026-12-05', 1)).toBe('2027-01-05')
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28')
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28')
    expect(addMonths('2026-12-05', 12)).toBe('2027-12-05')
  })
})

describe('extendAccess', () => {
  it('continues from the old end date when paid on time', () => {
    const r = extendAccess('2026-12-10T18:29:59.000Z', 1, NOW)
    expect(r.end).toBe('2027-01-10T18:29:59.000Z')
  })
  it('continues from the end date when paid within the grace days', () => {
    const r = extendAccess('2026-12-01T18:29:59.000Z', 1, NOW)
    expect(r.end).toBe('2027-01-01T18:29:59.000Z')
  })
  it('starts today after a longer gap or with no end date', () => {
    expect(extendAccess('2026-10-01T18:29:59.000Z', 1, NOW).end).toBe('2027-01-05T18:29:59.000Z')
    expect(extendAccess(null, 3, NOW).end).toBe('2027-03-05T18:29:59.000Z')
  })
})

describe('parseClaim', () => {
  it('accepts a normal UTR', () => {
    expect(parseClaim({ months: 3, utr: '4123 4567 8901', paidOn: '2026-12-05' }, NOW)).toEqual({
      claim: { months: 3, utr: '412345678901', paidOn: '2026-12-05', note: '' },
    })
  })
  it('refuses bad input', () => {
    expect(parseClaim({ months: 2, utr: '412345678901', paidOn: '2026-12-05' }, NOW)).toHaveProperty('error')
    expect(parseClaim({ months: 1, utr: '12', paidOn: '2026-12-05' }, NOW)).toHaveProperty('error')
    expect(parseClaim({ months: 1, utr: '412345678901', paidOn: '2026-12-06' }, NOW)).toHaveProperty('error')
    expect(parseClaim({ months: 1, utr: '412345678901', paidOn: '2026-09-01' }, NOW)).toHaveProperty('error')
  })
})

describe('upiPayLink', () => {
  it('builds a UPI link with the amount in rupees', () => {
    const link = upiPayLink({ price: 99900, priceGrowth: null, upiId: 'legal@okhdfc', payee: 'Legalright' }, 299700, 'CRM Anjali Stores')
    expect(link).toBe('upi://pay?pa=legal@okhdfc&pn=Legalright&am=2997.00&cu=INR&tn=CRM%20Anjali%20Stores')
  })
})

describe('amountFor', () => {
  it('charges 10 months for a year, as in the brochure', () => {
    expect(amountFor(117900, 1)).toBe(117900)
    expect(amountFor(117900, 6)).toBe(707400)
    expect(amountFor(99900, 12)).toBe(999000)
  })
})
