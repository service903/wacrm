import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
  baseSubject,
  extractEmail,
  extractName,
  htmlToText,
  isValidLocalPart,
  parseOurAddress,
  replyAddress,
  replySubject,
  safeFilename,
  slugifyLocalPart,
  splitAddresses,
  stripQuotedReply,
} from './mailbox'
import { verifyWebhookSignature } from './resend'

const DOMAIN = 'mail.example.com'
const THREAD = '3f2b9c1e-8a7d-4e6f-9b0a-1c2d3e4f5a6b'

describe('mailbox addresses', () => {
  it('slugifies business names', () => {
    expect(slugifyLocalPart('SB Associates')).toBe('sbassociates')
    expect(slugifyLocalPart('Café Délice & Co.')).toBe('cafedeliceco')
    expect(slugifyLocalPart('--a..b--')).toBe('a-b')
  })

  it('rejects reserved and malformed names', () => {
    expect(isValidLocalPart('sbassociates')).toBe(true)
    expect(isValidLocalPart('crm')).toBe(false)
    expect(isValidLocalPart('postmaster')).toBe(false)
    expect(isValidLocalPart('-bad')).toBe(false)
    expect(isValidLocalPart('a+b')).toBe(false)
  })

  it('round-trips the per-thread reply address', () => {
    const addr = replyAddress('sbassociates', THREAD, DOMAIN)
    expect(addr).toBe('sbassociates+t3f2b9c1e8a7d4e6f9b0a1c2d3e4f5a6b@mail.example.com')
    expect(parseOurAddress(addr, DOMAIN)).toEqual({ local: 'sbassociates', threadId: THREAD })
    expect(parseOurAddress(`"SB" <${addr.toUpperCase()}>`, DOMAIN)).toEqual({ local: 'sbassociates', threadId: THREAD })
  })

  it('handles plain mailbox and foreign addresses', () => {
    expect(parseOurAddress('sbassociates@mail.example.com', DOMAIN)).toEqual({ local: 'sbassociates', threadId: null })
    expect(parseOurAddress('someone@gmail.com', DOMAIN)).toBeNull()
    expect(parseOurAddress('x+tnothex@mail.example.com', DOMAIN)).toEqual({ local: 'x', threadId: null })
  })
})

describe('address parsing', () => {
  it('extracts addresses and names', () => {
    expect(extractEmail('"Ravi K" <Ravi@Example.com>')).toBe('ravi@example.com')
    expect(extractEmail('ravi@example.com')).toBe('ravi@example.com')
    expect(extractEmail('not an email')).toBeNull()
    expect(extractName('"Ravi K" <ravi@example.com>')).toBe('Ravi K')
    expect(extractName('ravi@example.com')).toBe('')
  })

  it('splits typed recipient lists and drops duplicates', () => {
    expect(splitAddresses('a@x.com, B@y.com; a@x.com\nc@z.com')).toEqual(['a@x.com', 'b@y.com', 'c@z.com'])
    expect(splitAddresses(['a@x.com', 'junk'])).toEqual(['a@x.com'])
  })
})

describe('subjects and bodies', () => {
  it('normalises reply prefixes', () => {
    expect(baseSubject('Re: RE: Fwd: Quote')).toBe('Quote')
    expect(replySubject('Re: Quote')).toBe('Re: Quote')
  })

  it('strips the quoted part of a reply', () => {
    const text = 'Thanks, received.\n\nOn Mon, 8 Dec 2026 at 10:00, SB <sb@x.com> wrote:\n> Please find attached'
    expect(stripQuotedReply(text)).toBe('Thanks, received.')
    expect(stripQuotedReply('> only quoted')).toBe('> only quoted')
  })

  it('turns HTML into readable text', () => {
    expect(htmlToText('<p>Hello&nbsp;<b>there</b></p><p>Line 2<br>Line 3</p><script>x()</script>')).toBe(
      'Hello there\n\nLine 2\nLine 3',
    )
  })

  it('makes file names safe for storage', () => {
    expect(safeFilename('../../etc/passwd')).toBe('.._.._etc_passwd')
    expect(safeFilename('  ')).toBe('file')
  })
})

describe('verifyWebhookSignature', () => {
  const key = Buffer.from('test-secret-key-bytes')
  const secret = `whsec_${key.toString('base64')}`
  const body = '{"type":"email.received"}'
  const now = Date.UTC(2026, 11, 8, 12, 0, 0)
  const ts = String(Math.floor(now / 1000))
  const sig = createHmac('sha256', key).update(`msg_1.${ts}.${body}`).digest('base64')

  it('accepts a correct signature', () => {
    expect(verifyWebhookSignature({ secret, id: 'msg_1', timestamp: ts, signature: `v1,${sig}`, body, now })).toBe(true)
    expect(
      verifyWebhookSignature({ secret, id: 'msg_1', timestamp: ts, signature: `v1,bogus v1,${sig}`, body, now }),
    ).toBe(true)
  })

  it('rejects a changed body, a wrong secret or an old timestamp', () => {
    expect(verifyWebhookSignature({ secret, id: 'msg_1', timestamp: ts, signature: `v1,${sig}`, body: body + ' ', now })).toBe(false)
    expect(
      verifyWebhookSignature({ secret: 'whsec_' + Buffer.from('other').toString('base64'), id: 'msg_1', timestamp: ts, signature: `v1,${sig}`, body, now }),
    ).toBe(false)
    expect(
      verifyWebhookSignature({ secret, id: 'msg_1', timestamp: ts, signature: `v1,${sig}`, body, now: now + 10 * 60_000 }),
    ).toBe(false)
    expect(verifyWebhookSignature({ secret, id: null, timestamp: ts, signature: `v1,${sig}`, body, now })).toBe(false)
  })
})
