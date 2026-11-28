import { describe, expect, it, vi } from 'vitest'
import { mirrorTemplateHeaderSample, isFetchableSampleUrl } from './template-header-mirror'

function storageMock(uploadError: { message: string } | null = null) {
  const upload = vi.fn(async () => ({ error: uploadError }))
  const getPublicUrl = vi.fn((path: string) => ({ data: { publicUrl: `https://cdn.example/${path}` } }))
  return { storage: { from: vi.fn(() => ({ upload, getPublicUrl })) }, upload }
}

const pngResponse = () =>
  new Response(new Uint8Array([137, 80, 78, 71]), {
    status: 200,
    headers: { 'content-type': 'image/png' },
  })

const base = { accountId: 'acct-1', templateName: 'crm_week_1', language: 'en' }

describe('mirrorTemplateHeaderSample', () => {
  it('copies the sample into the account folder and returns its public URL', async () => {
    const { storage, upload } = storageMock()
    const url = await mirrorTemplateHeaderSample({
      ...base,
      storage,
      sampleUrl: 'https://scontent.whatsapp.net/v/sample.png?sig=1',
      fetchImpl: vi.fn(async () => pngResponse()),
    })
    expect(url).toBe('https://cdn.example/account-acct-1/template-headers/en_crm_week_1.png')
    expect(upload).toHaveBeenCalledWith(
      'account-acct-1/template-headers/en_crm_week_1.png',
      expect.any(Buffer),
      expect.objectContaining({ contentType: 'image/png', upsert: true }),
    )
  })

  it('skips handles that are not links', async () => {
    const { storage } = storageMock()
    const fetchImpl = vi.fn()
    const url = await mirrorTemplateHeaderSample({ ...base, storage, sampleUrl: '4::aW1hZ2U=', fetchImpl })
    expect(url).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('returns null when the link has expired', async () => {
    const { storage } = storageMock()
    const fetchImpl = vi.fn(async () => new Response('gone', { status: 403 }))
    expect(
      await mirrorTemplateHeaderSample({ ...base, storage, sampleUrl: 'https://x.test/a', fetchImpl }),
    ).toBeNull()
  })

  it('returns null for unsupported file types', async () => {
    const { storage } = storageMock()
    const fetchImpl = vi.fn(
      async () => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    )
    expect(
      await mirrorTemplateHeaderSample({ ...base, storage, sampleUrl: 'https://x.test/a', fetchImpl }),
    ).toBeNull()
  })

  it('returns null when the upload fails', async () => {
    const { storage } = storageMock({ message: 'mime not allowed' })
    const fetchImpl = vi.fn(async () => pngResponse())
    expect(
      await mirrorTemplateHeaderSample({ ...base, storage, sampleUrl: 'https://x.test/a', fetchImpl }),
    ).toBeNull()
  })

  it('recognises fetchable links', () => {
    expect(isFetchableSampleUrl('https://a.test/x')).toBe(true)
    expect(isFetchableSampleUrl('4::handle')).toBe(false)
    expect(isFetchableSampleUrl(null)).toBe(false)
  })
})
