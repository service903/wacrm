import { describe, expect, it } from 'vitest'

import { documentEmail } from '@/lib/documents/email-text'
import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'

import { quoteTemplatePayload } from './quote-template'
import { quoteSignText } from './quotes'

const items = [{ name: 'GeM Registration - Professional Fee' }]

describe('quotation messages name the service', () => {
  it('has a template Meta can accept', () => {
    expect(() => validateTemplatePayload(quoteTemplatePayload('https://crm.lglright.com/sign/', 'Review and sign'))).not.toThrow()
  })
  it('on WhatsApp', () => {
    const q = { number: 'QT/1', total: 499900, valid_until: '2026-12-30' }
    expect(quoteSignText({ ...q, items })).toContain('*QT/1* for *GeM Registration*.')
    expect(quoteSignText(q)).toContain('*QT/1*.\nAmount:')
  })
  it('by email', () => {
    const mail = documentEmail({
      kind: 'quotation', title: 'Quotation', number: 'QT/1', date: '2026-12-26', total: 499900,
      customerName: 'Anu', business: 'Legalright', service: 'GeM Registration',
    })
    expect(mail.text).toContain('quotation QT/1 for GeM Registration, amount')
    expect(mail.text).toContain('Service: GeM Registration')
  })
})
