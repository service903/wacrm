import { describe, expect, it } from 'vitest'

import { interactivePayloadPreviewText, validateInteractivePayload } from './interactive'

describe('link button messages', () => {
  const ok = { kind: 'link_button', body: 'Invoice due', button_text: 'View and pay', url: 'https://crm.lglright.com/pay/abc' } as const

  it('accepts a short label and an https link', () => {
    expect(validateInteractivePayload(ok).ok).toBe(true)
    expect(interactivePayloadPreviewText(ok)).toBe('Invoice due')
  })

  it('rejects long labels and non https links', () => {
    expect(validateInteractivePayload({ ...ok, button_text: 'x'.repeat(21) }).ok).toBe(false)
    expect(validateInteractivePayload({ ...ok, url: 'http://x.com' }).ok).toBe(false)
    expect(validateInteractivePayload({ ...ok, url: 'javascript:alert(1)' }).ok).toBe(false)
  })
})
