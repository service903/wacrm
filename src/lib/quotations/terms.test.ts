import { describe, expect, it } from 'vitest'

import { QUOTE_TERMS_KINDS, QUOTE_TERMS_MAX, quoteTermsFor, suggestedQuoteTerms } from './terms'
import { parseSettings } from '@/lib/invoices/settings'

describe('quotation terms', () => {
  it('suggests terms with the validity days and fits the limit', () => {
    const t = suggestedQuoteTerms(30)
    expect(t).toContain('valid for 30 days')
    expect(t.length).toBeLessThanOrEqual(QUOTE_TERMS_MAX)
    expect(suggestedQuoteTerms(0)).toContain('valid for 15 days')
  })
  it('falls back to the invoice terms when empty', () => {
    expect(quoteTermsFor({ terms: 'Pay in 7 days', quoteTerms: '  ' })).toBe('Pay in 7 days')
    expect(quoteTermsFor({ terms: 'Pay in 7 days', quoteTerms: 'Valid 15 days' })).toBe('Valid 15 days')
  })
  it('saves quote terms from the settings form', () => {
    const r = parseSettings({ legalName: 'A', stateCode: '32', gstRegistered: false, quoteTerms: ' x '.repeat(400) })
    expect('row' in r && (r.row.quote_terms as string).length).toBeLessThanOrEqual(QUOTE_TERMS_MAX)
    const e = parseSettings({ legalName: 'A', stateCode: '32', gstRegistered: false })
    expect('row' in e && e.row.quote_terms).toBe('')
  })
})

describe('the three ready sets', () => {
  it('each is numbered, fits the box and names the days', () => {
    for (const kind of QUOTE_TERMS_KINDS) {
      const text = suggestedQuoteTerms(365, kind)
      expect(text.length).toBeLessThanOrEqual(QUOTE_TERMS_MAX)
      expect(text.startsWith('1. This quotation is valid for 365 days')).toBe(true)
      expect(text.split('\n').every((l, i) => l.startsWith(`${i + 1}. `))).toBe(true)
    }
  })
})
