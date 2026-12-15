import { describe, expect, it } from 'vitest'

import { sanitizeEmailHtml } from '@/lib/email/rich-html'

import { documentEmail, emailDate, rupees } from './email-text'

const base = {
  title: 'Tax Invoice',
  number: 'SKY/26-27/0014',
  date: '2026-12-10',
  total: 95400000,
  customerName: 'Mr. Jacob Varghese',
  business: 'Skyline Builders',
}

describe('document email', () => {
  it('formats dates and rupees the Indian way', () => {
    expect(emailDate('2026-12-15')).toBe('15 Dec 2026')
    expect(rupees(95400000)).toBe('9,54,000')
    expect(rupees(12345050)).toBe('1,23,450.50')
    expect(rupees(99900)).toBe('999')
  })
  it('writes an unpaid invoice email with the due date and pay link', () => {
    const m = documentEmail({ ...base, kind: 'invoice', status: 'unpaid', dueOrValid: '2026-12-17', payLink: 'https://crm.example/pay/abc' })
    expect(m.subject).toBe('Tax Invoice SKY/26-27/0014 from Skyline Builders')
    expect(m.text).toContain('Dear Jacob,')
    expect(m.text).toContain('please find attached invoice SKY/26-27/0014 for ₹9,54,000'.replace('please', 'Please'))
    expect(m.text).toContain('Kindly pay by 17 Dec 2026.')
    expect(m.text).toContain('View and pay: https://crm.example/pay/abc')
    expect(m.html).toContain('href="https://crm.example/pay/abc"')
    // The CRM mailbox cleans HTML before sending: the link and the table survive.
    const clean = sanitizeEmailHtml(m.html)
    expect(clean).toContain('href="https://crm.example/pay/abc"')
    expect(clean).toContain('<table')
    expect(clean).toContain('9,54,000')
    expect(m.text).toContain('Regards,\nSkyline Builders')
  })
  it('thanks for a paid invoice and shows no pay link', () => {
    const m = documentEmail({ ...base, kind: 'invoice', status: 'paid', payLink: 'https://x/pay' })
    expect(m.subject).toContain('(paid)')
    expect(m.text).toContain('Thank you for your payment.')
    expect(m.text).not.toContain('https://x/pay')
  })
  it('writes a quotation email with the validity', () => {
    const m = documentEmail({ ...base, kind: 'quotation', title: 'Quotation', number: 'QT/26-27/0005', dueOrValid: '2026-12-30' })
    expect(m.subject).toBe('Quotation QT/26-27/0005 from Skyline Builders')
    expect(m.text).toContain('valid until 30 Dec 2026')
    expect(m.text).toContain('simply reply to this email')
  })
  it('writes a gentle payment reminder', () => {
    const m = documentEmail({ ...base, kind: 'reminder', status: 'unpaid', dueOrValid: '2026-12-08', payLink: 'https://x/pay' })
    expect(m.subject).toBe('Payment reminder: invoice SKY/26-27/0014 for ₹9,54,000')
    expect(m.text).toContain('was due on 8 Dec 2026')
    expect(m.text).toContain('If you have already paid')
  })
  it('escapes names in the HTML and greets without a name', () => {
    const m = documentEmail({ ...base, kind: 'invoice', customerName: '', business: 'A <b>&</b> Co' })
    expect(m.text).toContain('Dear Customer,')
    expect(m.html).toContain('A &lt;b&gt;&amp;&lt;/b&gt; Co')
  })
})
