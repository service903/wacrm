import { afterEach, describe, expect, it, vi } from 'vitest'

import { sendInteractiveFlow } from './meta-api'

afterEach(() => vi.unstubAllGlobals())

function stub() {
  const fetch = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetch)
  return () => JSON.parse(fetch.mock.calls[0][1].body as string).interactive
}

const base = {
  phoneNumberId: '123',
  accessToken: 'real',
  to: '919876543210',
  bodyText: 'Please fill in this form.',
  flowId: '999',
  cta: 'Open form',
}

describe('sendInteractiveFlow header', () => {
  it('sends the banner as an image header', async () => {
    const sent = stub()
    await sendInteractiveFlow({ ...base, headerMedia: { type: 'image', link: 'https://x.com/b.jpg' } })
    expect(sent().header).toEqual({ type: 'image', image: { link: 'https://x.com/b.jpg' } })
  })

  it('keeps a text header when there is no banner', async () => {
    const sent = stub()
    await sendInteractiveFlow({ ...base, headerText: 'GeM Registration' })
    expect(sent().header).toEqual({ type: 'text', text: 'GeM Registration' })
  })
})
