import { describe, expect, it } from 'vitest'

import { parseDocumentReply } from './document'

const acc = '11111111-1111-4111-8111-111111111111'
const base = 'https://x.supabase.co'

describe('parseDocumentReply', () => {
  it('accepts a file in the account library and builds its URL', () => {
    const r = parseDocumentReply({ media_path: `account-${acc}/library/1-Prospectus.pdf`, filename: ' Prospectus.pdf ', content_text: '  Our prospectus ' }, acc, base)
    expect(r).toEqual({
      media_url: `${base}/storage/v1/object/public/chat-media/account-${acc}/library/1-Prospectus.pdf`,
      media_path: `account-${acc}/library/1-Prospectus.pdf`,
      filename: 'Prospectus.pdf',
      content_text: 'Our prospectus',
    })
  })
  it("refuses another account's file, a path outside the library, or a wrong URL", () => {
    expect(parseDocumentReply({ media_path: 'account-other/library/a.pdf', filename: 'a.pdf' }, acc, base)).toHaveProperty('error')
    expect(parseDocumentReply({ media_path: `account-${acc}/a.pdf`, filename: 'a.pdf' }, acc, base)).toHaveProperty('error')
    expect(parseDocumentReply({ media_path: `account-${acc}/library/../x.pdf`, filename: 'a.pdf' }, acc, base)).toHaveProperty('error')
    expect(parseDocumentReply({ media_path: `account-${acc}/library/a.pdf`, media_url: 'https://evil/a.pdf', filename: 'a.pdf' }, acc, base)).toHaveProperty('error')
  })
})
