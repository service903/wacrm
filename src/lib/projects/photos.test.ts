import { describe, expect, it } from 'vitest'

import { parsePhotos } from './photos'

const acc = '11111111-2222-3333-4444-555555555555'
const good = `https://x.supabase.co/storage/v1/object/public/chat-media/account-${acc}/projects/1-site.jpg`

describe('parsePhotos', () => {
  it('accepts the account own uploads', () => {
    expect(parsePhotos([good], acc)).toEqual({ urls: [good] })
    expect(parsePhotos(undefined, acc)).toEqual({ urls: [] })
  })

  it('rejects other accounts, other sites and too many', () => {
    expect('error' in parsePhotos([good.replace(acc, '99999999-2222-3333-4444-555555555555')], acc)).toBe(true)
    expect('error' in parsePhotos(['https://evil.example/a.jpg'], acc)).toBe(true)
    expect('error' in parsePhotos([good.replace('https', 'http')], acc)).toBe(true)
    expect('error' in parsePhotos(Array(7).fill(good), acc)).toBe(true)
  })
})
