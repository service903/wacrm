import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  requireRole: vi.fn(),
  exchange: vi.fn(),
  save: vi.fn(),
}))

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>('@/lib/auth/account')
  return { ...actual, requireRole: h.requireRole }
})
vi.mock('@/lib/whatsapp/meta-api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/whatsapp/meta-api')>(
    '@/lib/whatsapp/meta-api',
  )
  return { ...actual, exchangeEmbeddedSignupCode: h.exchange }
})
vi.mock('@/lib/whatsapp/save-connection', () => ({ saveWhatsAppConnection: h.save }))

import { GET, POST } from './route'
import { ForbiddenError } from '@/lib/auth/account'
import { MetaApiError } from '@/lib/whatsapp/meta-api'

const CTX = { supabase: {}, accountId: 'acct-1', userId: `user-${Math.random()}` }

function post(body: unknown) {
  return POST(
    new Request('http://localhost/api/whatsapp/embedded-signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )
}

const GOOD = { code: 'abc', phone_number_id: '111', waba_id: '222', pin: '123456' }

beforeEach(() => {
  vi.stubEnv('META_ES_APP_ID', 'es-app')
  vi.stubEnv('META_ES_APP_SECRET', 'es-secret')
  vi.stubEnv('META_ES_CONFIG_ID', 'cfg-9')
  h.requireRole.mockResolvedValue({ ...CTX, userId: `user-${Math.random()}` })
  h.exchange.mockResolvedValue('customer-token')
  h.save.mockResolvedValue(NextResponse.json({ success: true, saved: true }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('GET /api/whatsapp/embedded-signup', () => {
  it('returns the public ids when configured', async () => {
    const res = await GET()
    expect(await res.json()).toEqual({
      enabled: true,
      appId: 'es-app',
      configId: 'cfg-9',
      graphVersion: 'v21.0',
    })
  })

  it('never exposes the app secret', async () => {
    const text = await (await GET()).text()
    expect(text).not.toContain('es-secret')
  })

  it('reports disabled when any env var is missing', async () => {
    vi.stubEnv('META_ES_CONFIG_ID', '')
    expect(await (await GET()).json()).toEqual({ enabled: false })
  })

  it('is admin-only', async () => {
    h.requireRole.mockRejectedValue(new ForbiddenError())
    expect((await GET()).status).toBe(403)
  })
})

describe('POST /api/whatsapp/embedded-signup', () => {
  it('exchanges the code and saves through the shared connection path', async () => {
    const res = await post(GOOD)
    expect(res.status).toBe(200)
    expect(h.exchange).toHaveBeenCalledWith({ appId: 'es-app', appSecret: 'es-secret', code: 'abc' })
    expect(h.save).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: 'acct-1' }),
      { phone_number_id: '111', waba_id: '222', access_token: 'customer-token', pin: '123456' },
    )
  })

  it('is admin-only', async () => {
    h.requireRole.mockRejectedValue(new ForbiddenError())
    expect((await post(GOOD)).status).toBe(403)
    expect(h.exchange).not.toHaveBeenCalled()
  })

  it('answers 503 when the deployment is not configured', async () => {
    vi.stubEnv('META_ES_APP_SECRET', '')
    expect((await post(GOOD)).status).toBe(503)
    expect(h.exchange).not.toHaveBeenCalled()
  })

  it.each([
    ['missing code', { ...GOOD, code: '' }],
    ['non-numeric phone id', { ...GOOD, phone_number_id: '+91 90000' }],
    ['missing waba id', { ...GOOD, waba_id: undefined }],
    ['short pin', { ...GOOD, pin: '123' }],
    ['non-digit pin', { ...GOOD, pin: '12345a' }],
  ])('rejects %s before calling Meta', async (_label, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(h.exchange).not.toHaveBeenCalled()
    expect(h.save).not.toHaveBeenCalled()
  })

  it('reports a failed code exchange with Meta details and saves nothing', async () => {
    h.exchange.mockRejectedValue(
      new MetaApiError('This authorization code has expired.', {
        code: 100,
        subcode: 36007,
        fbtraceId: 'trace-1',
        httpStatus: 400,
      }),
    )
    const res = await post(GOOD)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.error).toContain('expired')
    expect(json.meta).toMatchObject({ step: 'exchange_code', fbtrace_id: 'trace-1', code: 100 })
    expect(h.save).not.toHaveBeenCalled()
  })
})
