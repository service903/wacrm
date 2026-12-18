/**
 * Demo mode for sales demos and product videos.
 *
 * A demo account gets a pretend WhatsApp connection whose number id
 * starts with `demo-` and whose token is DEMO_ACCESS_TOKEN. Every Meta
 * call made with either is answered here with a believable reply, and
 * nothing leaves the server: no message can ever reach WhatsApp from a
 * demo account. Only a platform admin can switch it on (Platform page).
 */

export const DEMO_PHONE_PREFIX = 'demo-'
export const DEMO_ACCESS_TOKEN = 'demo-token-not-a-real-meta-token'
export const DEMO_DISPLAY_NUMBER = '+91 55502 00000'
export const DEMO_VERIFIED_NAME = 'Demo business'

export function isDemoPhoneNumberId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(DEMO_PHONE_PREFIX)
}

/** Number id for an account's demo connection (unique per account). */
export function demoPhoneNumberId(accountId: string): string {
  return `${DEMO_PHONE_PREFIX}${accountId.replace(/-/g, '').slice(0, 12)}`
}

function headerValue(init: RequestInit | undefined, name: string): string {
  const h = init?.headers
  if (!h) return ''
  if (h instanceof Headers) return h.get(name) ?? ''
  if (Array.isArray(h)) {
    const hit = h.find(([k]) => k.toLowerCase() === name.toLowerCase())
    return hit ? hit[1] : ''
  }
  const rec = h as Record<string, string>
  const key = Object.keys(rec).find((k) => k.toLowerCase() === name.toLowerCase())
  return key ? rec[key] : ''
}

/** True when this request belongs to a demo connection. */
export function isDemoMetaRequest(url: string, init?: RequestInit): boolean {
  if (headerValue(init, 'authorization').includes(DEMO_ACCESS_TOKEN)) return true
  if (url.includes(DEMO_ACCESS_TOKEN)) return true
  try {
    return new URL(url).pathname.split('/').some(isDemoPhoneNumberId)
  } catch {
    return false
  }
}

function demoId(prefix: string): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** The pretend reply Meta would have sent. */
export function demoMetaResponse(url: string, init?: RequestInit): Response {
  const method = (init?.method ?? 'GET').toUpperCase()
  let path = url
  try {
    path = new URL(url).pathname
  } catch {
    // keep the raw url
  }

  if (method === 'POST' && path.endsWith('/messages')) {
    let to = ''
    try {
      const body = JSON.parse(String(init?.body ?? '{}')) as { to?: string }
      to = body.to ?? ''
    } catch {
      // ignore
    }
    return json({
      messaging_product: 'whatsapp',
      contacts: to ? [{ input: to, wa_id: to.replace(/\D/g, '') }] : [],
      messages: [{ id: demoId('wamid.DEMO.') }],
    })
  }
  if (method === 'POST' && path.endsWith('/message_templates')) {
    return json({ id: demoId('demo-tpl-'), status: 'APPROVED', category: 'MARKETING' })
  }
  if (method === 'GET' && path.split('/').some(isDemoPhoneNumberId)) {
    const id = path.split('/').find(isDemoPhoneNumberId) ?? ''
    return json({
      id,
      display_phone_number: DEMO_DISPLAY_NUMBER,
      verified_name: DEMO_VERIFIED_NAME,
      quality_rating: 'GREEN',
      whatsapp_business_manager_messaging_limit: 'TIER_1K',
    })
  }
  return json({ success: true, id: demoId('demo-'), data: [] })
}

/**
 * Drop-in for `fetch` in the Meta helpers: demo requests get the pretend
 * reply, everything else goes to the real fetch (looked up at call time,
 * so tests that stub the global fetch still work).
 */
export function demoAwareFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (isDemoMetaRequest(url, init)) return Promise.resolve(demoMetaResponse(url, init))
  return globalThis.fetch(input, init)
}
