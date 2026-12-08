import { afterEach, describe, expect, it, vi } from 'vitest'

import { EmailError, formatFrom, isValidEmail, sendEmail, textToHtml } from './resend'

describe('isValidEmail', () => {
  it('accepts normal addresses', () => {
    expect(isValidEmail('santhosh@example.com')).toBe(true)
    expect(isValidEmail('a.b+tag@mail.example.co.in')).toBe(true)
  })
  it('rejects typos and header tricks', () => {
    expect(isValidEmail('no-at-sign.com')).toBe(false)
    expect(isValidEmail('a@b')).toBe(false)
    expect(isValidEmail('a b@example.com')).toBe(false)
    expect(isValidEmail('a@example.com, b@example.com')).toBe(false)
    expect(isValidEmail('"x" <a@example.com>')).toBe(false)
  })
})

describe('formatFrom', () => {
  it('quotes the business name', () => {
    expect(formatFrom('SB Associates', 'crm@mail.example.com')).toBe('"SB Associates" <crm@mail.example.com>')
  })
  it('strips characters that could break the header', () => {
    expect(formatFrom('Evil\r\nBcc: x@y.com "<>', 'crm@mail.example.com')).toBe(
      '"Evil Bcc: x@y.com" <crm@mail.example.com>',
    )
  })
  it('falls back to the bare address', () => {
    expect(formatFrom('  ', 'crm@mail.example.com')).toBe('crm@mail.example.com')
  })
})

describe('textToHtml', () => {
  it('escapes HTML and keeps paragraphs and line breaks', () => {
    const html = textToHtml('Hi <b>Ravi</b>,\nThanks.\n\nRegards')
    expect(html).toContain('Hi &lt;b&gt;Ravi&lt;/b&gt;,<br>Thanks.')
    expect(html).toContain('>Regards</p>')
    expect(html).not.toContain('<b>')
  })
})

describe('sendEmail', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('refuses when email is not configured', async () => {
    vi.stubEnv('RESEND_API_KEY', '')
    vi.stubEnv('EMAIL_FROM_ADDRESS', '')
    await expect(sendEmail({ fromName: 'X', to: 'a@example.com', subject: 's', text: 't' })).rejects.toMatchObject({
      status: 503,
    })
  })

  it('posts to Resend and returns the id', async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-key')
    vi.stubEnv('EMAIL_FROM_ADDRESS', 'crm@mail.example.com')
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: 'em_1' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const id = await sendEmail({
      fromName: 'SB Associates',
      to: 'a@example.com',
      replyTo: 'owner@example.com',
      subject: 'Quote',
      text: 'Hello',
    })

    expect(id).toBe('em_1')
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.from).toBe('"SB Associates" <crm@mail.example.com>')
    expect(body.to).toEqual(['a@example.com'])
    expect(body.reply_to).toBe('owner@example.com')
    expect(body.attachments).toBeUndefined()
  })

  it("passes on Resend's reason when it refuses", async () => {
    vi.stubEnv('RESEND_API_KEY', 'test-key')
    vi.stubEnv('EMAIL_FROM_ADDRESS', 'crm@mail.example.com')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: 'Domain not verified' }), { status: 403 })),
    )
    const err = await sendEmail({ fromName: 'X', to: 'a@example.com', subject: 's', text: 't' }).catch((e) => e)
    expect(err).toBeInstanceOf(EmailError)
    expect(err.message).toBe('Email not sent: Domain not verified')
  })
})
