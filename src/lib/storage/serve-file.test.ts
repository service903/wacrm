import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/admin', () => ({ supabaseServiceRole: vi.fn() }))

import { contentDisposition, fileNameOf } from './serve-file'

describe('serving stored files', () => {
  it('names the file after the last part of the path', () => {
    expect(fileNameOf('account-1/invoices/INV-26-27-0004.pdf')).toBe('INV-26-27-0004.pdf')
  })
  it('opens in the browser by default and downloads when asked', () => {
    expect(contentDisposition('a.pdf', false)).toMatch(/^inline; filename="a.pdf"/)
    expect(contentDisposition('a.pdf', true)).toMatch(/^attachment;/)
  })
  it('keeps non-English names and never breaks the header', () => {
    const h = contentDisposition('ക "x".pdf', false)
    expect(h).toContain(`filename*=UTF-8''${encodeURIComponent('ക "x".pdf')}`)
    expect(h).not.toMatch(/filename="[^"]*"[^;]*"/)
  })
})
