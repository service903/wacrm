import { describe, expect, it } from 'vitest'

import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'
import { inboxInviteText, inviteNumber, inviteParams, inviteTemplatePayload } from './invite'

describe('invite from the inbox', () => {
  it('is a template Meta can accept', () => {
    expect(() => validateTemplatePayload(inviteTemplatePayload())).not.toThrow()
  })
  it('fills every blank', () => {
    const text = inboxInviteText(inviteParams('Anu', 42, 'https://crm.lglright.com/', 'a@b.com'))
    expect(text).toContain('Hi Anu,')
    expect(text).toContain('free for 42 days')
    expect(text).toContain('https://crm.lglright.com/signup?email=a%40b.com')
    expect(text).not.toContain('{{')
  })
  it('reads mobile numbers', () => {
    expect(inviteNumber('98765 43210')).toBe('+919876543210')
    expect(inviteNumber('+91 98765-43210')).toBe('+919876543210')
    expect(inviteNumber('12345')).toBeNull()
  })
})
