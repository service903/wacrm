import { afterEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ getTokenAppId: vi.fn() }))
vi.mock('@/lib/whatsapp/meta-api', () => ({ getTokenAppId: h.getTokenAppId }))

import { configuredMetaAppIds, embeddedSignupConfig, resolveAppIdForToken } from './meta-apps'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('embeddedSignupConfig', () => {
  it('needs all three env vars', () => {
    vi.stubEnv('META_ES_APP_ID', 'a')
    vi.stubEnv('META_ES_APP_SECRET', 's')
    vi.stubEnv('META_ES_CONFIG_ID', '')
    expect(embeddedSignupConfig()).toBeNull()
    vi.stubEnv('META_ES_CONFIG_ID', ' c ')
    expect(embeddedSignupConfig()).toEqual({ appId: 'a', appSecret: 's', configId: 'c' })
  })
})

describe('configuredMetaAppIds', () => {
  it('lists both apps once each', () => {
    vi.stubEnv('META_APP_ID', 'old')
    vi.stubEnv('META_ES_APP_ID', 'new')
    expect(configuredMetaAppIds()).toEqual(['old', 'new'])
    vi.stubEnv('META_ES_APP_ID', 'old')
    expect(configuredMetaAppIds()).toEqual(['old'])
  })
})

describe('resolveAppIdForToken', () => {
  it('uses the only app without asking Meta', async () => {
    vi.stubEnv('META_APP_ID', 'old')
    vi.stubEnv('META_ES_APP_ID', '')
    expect(await resolveAppIdForToken('tok')).toBe('old')
    expect(h.getTokenAppId).not.toHaveBeenCalled()
  })

  it('returns null with no apps configured', async () => {
    vi.stubEnv('META_APP_ID', '')
    vi.stubEnv('META_ES_APP_ID', '')
    expect(await resolveAppIdForToken('tok')).toBeNull()
  })

  it('picks the token\'s own app when two are configured', async () => {
    vi.stubEnv('META_APP_ID', 'old')
    vi.stubEnv('META_ES_APP_ID', 'new')
    h.getTokenAppId.mockResolvedValue('new')
    expect(await resolveAppIdForToken('tok')).toBe('new')
  })

  it('falls back to META_APP_ID when Meta is silent or names a foreign app', async () => {
    vi.stubEnv('META_APP_ID', 'old')
    vi.stubEnv('META_ES_APP_ID', 'new')
    h.getTokenAppId.mockResolvedValue(null)
    expect(await resolveAppIdForToken('tok')).toBe('old')
    h.getTokenAppId.mockResolvedValue('someone-else')
    expect(await resolveAppIdForToken('tok')).toBe('old')
  })
})
