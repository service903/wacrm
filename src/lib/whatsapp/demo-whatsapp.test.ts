import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DEMO_ACCESS_TOKEN,
  demoAwareFetch,
  demoPhoneNumberId,
  isDemoMetaRequest,
  isDemoPhoneNumberId,
} from './demo-whatsapp'
import { sendTemplateMessage, sendTextMessage } from './meta-api'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('demo WhatsApp', () => {
  it('recognises demo number ids', () => {
    const id = demoPhoneNumberId('1234abcd-0000-1111-2222-333344445555')
    expect(id).toBe('demo-1234abcd0000')
    expect(isDemoPhoneNumberId(id)).toBe(true)
    expect(isDemoPhoneNumberId('1573627496970671')).toBe(false)
    expect(isDemoPhoneNumberId(null)).toBe(false)
  })

  it('spots demo requests by number id or token', () => {
    expect(isDemoMetaRequest('https://graph.facebook.com/v21.0/demo-abc/messages')).toBe(true)
    expect(
      isDemoMetaRequest('https://graph.facebook.com/v21.0/123/messages', {
        headers: { Authorization: `Bearer ${DEMO_ACCESS_TOKEN}` },
      }),
    ).toBe(true)
    expect(
      isDemoMetaRequest('https://graph.facebook.com/v21.0/123/messages', {
        headers: { Authorization: 'Bearer real' },
      }),
    ).toBe(false)
  })

  it('never calls the network for a demo send', async () => {
    const real = vi.fn()
    vi.stubGlobal('fetch', real)
    const res = await sendTextMessage({
      phoneNumberId: 'demo-abc',
      accessToken: DEMO_ACCESS_TOKEN,
      to: '919876543210',
      text: 'Hello',
    })
    expect(res.messageId).toMatch(/^wamid\.DEMO\./)
    const tpl = await sendTemplateMessage({
      phoneNumberId: 'demo-abc',
      accessToken: DEMO_ACCESS_TOKEN,
      to: '919876543210',
      templateName: 'welcome',
      language: 'en',
    } as Parameters<typeof sendTemplateMessage>[0])
    expect(tpl.messageId).toMatch(/^wamid\.DEMO\./)
    expect(real).not.toHaveBeenCalled()
  })

  it('passes real requests through', async () => {
    const real = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', real)
    await demoAwareFetch('https://graph.facebook.com/v21.0/123/messages', {
      headers: { Authorization: 'Bearer real' },
    })
    expect(real).toHaveBeenCalledTimes(1)
  })
})
