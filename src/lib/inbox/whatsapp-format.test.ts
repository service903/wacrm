import { describe, expect, it } from 'vitest'

import { hasWhatsAppFormatting, parseWhatsAppFormatting } from './whatsapp-format'

describe('parseWhatsAppFormatting', () => {
  it('reads bold, italic, strikethrough and monospace', () => {
    expect(parseWhatsAppFormatting('*Legalright CRM*\nTotal')).toEqual([
      { text: 'Legalright CRM', bold: true },
      { text: '\nTotal' },
    ])
    expect(parseWhatsAppFormatting('a _b_ ~c~ ```d*e*```')).toEqual([
      { text: 'a ' },
      { text: 'b', italic: true },
      { text: ' ' },
      { text: 'c', strike: true },
      { text: ' ' },
      { text: 'd*e*', code: true },
    ])
  })

  it('nests styles', () => {
    expect(parseWhatsAppFormatting('*bold _both_*')).toEqual([
      { text: 'bold ', bold: true },
      { text: 'both', bold: true, italic: true },
    ])
  })

  it('leaves markers that are not formatting alone', () => {
    expect(parseWhatsAppFormatting('2*3*4')).toEqual([{ text: '2*3*4' }])
    expect(parseWhatsAppFormatting('a * b * c')).toEqual([{ text: 'a * b * c' }])
    expect(parseWhatsAppFormatting('snake_case_name')).toEqual([{ text: 'snake_case_name' }])
    expect(parseWhatsAppFormatting('*open\nclose*')).toEqual([{ text: '*open\nclose*' }])
  })

  it('works next to punctuation', () => {
    expect(parseWhatsAppFormatting('(*yes*), ok')).toEqual([
      { text: '(' },
      { text: 'yes', bold: true },
      { text: '), ok' },
    ])
  })

  it('never formats inside links', () => {
    expect(parseWhatsAppFormatting('see https://x.com/_a_/b*c* now')).toEqual([
      { text: 'see https://x.com/_a_/b*c* now' },
    ])
    expect(parseWhatsAppFormatting('*Pay* at www.site.com/_x_')).toEqual([
      { text: 'Pay', bold: true },
      { text: ' at www.site.com/_x_' },
    ])
  })

  it('ends a link before a closing marker', () => {
    expect(parseWhatsAppFormatting('*see https://x.com/pay*')).toEqual([
      { text: 'see https://x.com/pay', bold: true },
    ])
  })

  it('handles empty text', () => {
    expect(parseWhatsAppFormatting('')).toEqual([])
    expect(hasWhatsAppFormatting('plain')).toBe(false)
    expect(hasWhatsAppFormatting('*x*')).toBe(true)
  })
})
