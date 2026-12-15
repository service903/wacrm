import { describe, expect, it } from 'vitest'

import { cleanEmail, delivered, deliveryError, failed, SENT, skipped } from './deliver'

describe('deliver', () => {
  it('accepts real addresses and skips reserved demo domains', () => {
    expect(cleanEmail(' Anu@Gmail.com ')).toBe('anu@gmail.com')
    expect(cleanEmail('jacob@example.com')).toBeNull()
    expect(cleanEmail('a@mail.example.org')).toBeNull()
    expect(cleanEmail('a@school.example')).toBeNull()
    expect(cleanEmail('a@x.test')).toBeNull()
    expect(cleanEmail('not an email')).toBeNull()
    expect(cleanEmail(null)).toBeNull()
    expect(cleanEmail('a@examples.com')).toBe('a@examples.com')
  })
  it('counts a document as delivered when either channel sent it', () => {
    expect(delivered({ whatsapp: failed('window closed'), email: { ...SENT, to: 'a@b.in' } })).toBe(true)
    expect(delivered({ whatsapp: SENT, email: { ...skipped('no_email'), to: null } })).toBe(true)
    expect(delivered({ whatsapp: skipped('not_connected'), email: { ...skipped('no_email'), to: null } })).toBe(false)
  })
  it('explains why nothing was sent', () => {
    expect(deliveryError({ whatsapp: failed('Template not approved'), email: { ...skipped('no_email'), to: null } })).toBe('Template not approved')
    expect(deliveryError({ whatsapp: skipped('not_connected'), email: { ...skipped('no_email'), to: null } })).toBe(
      'WhatsApp is not connected and the customer has no email address.',
    )
  })
})
