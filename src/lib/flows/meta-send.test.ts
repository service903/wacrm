import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ inserted: [] as Record<string, unknown>[] }))

vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data: table === 'contacts' ? { id: 'c1', phone: '919800000000' } : { phone_number_id: 'p1', access_token: 'x' },
          error: null,
        }),
        single: async () => ({ data: { phone_number_id: 'p1', access_token: 'x' }, error: null }),
        insert: async (row: Record<string, unknown>) => {
          if (table === 'messages') h.inserted.push(row)
          return { error: null }
        },
      }
      return chain
    },
  }),
}))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }))
vi.mock('@/lib/whatsapp/conversation-scope', () => ({ assertConversationInAccount: async () => undefined }))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendMediaMessage: vi.fn(async () => ({ messageId: 'wamid.1' })),
  sendTextMessage: vi.fn(),
  sendInteractiveButtons: vi.fn(),
  sendInteractiveList: vi.fn(),
}))

import { engineSendMedia } from './meta-send'

const base = { accountId: 'a1', userId: 'u1', conversationId: 'v1', contactId: 'c1' }

describe('engineSendMedia', () => {
  beforeEach(() => {
    h.inserted.length = 0
  })

  it.each(['image', 'video', 'document'] as const)('saves the link of a sent %s, so the inbox can open it', async (kind) => {
    await engineSendMedia({ ...base, kind, link: 'https://files.test/a', caption: 'Our brochure' })
    expect(h.inserted[0]).toMatchObject({ content_type: kind, media_url: 'https://files.test/a', content_text: 'Our brochure' })
  })

  it('shows the file name of a document without a caption', async () => {
    await engineSendMedia({ ...base, kind: 'document', link: 'https://files.test/a.pdf', filename: 'Brochure.pdf' })
    expect(h.inserted[0]).toMatchObject({ content_text: 'Brochure.pdf' })
  })

  it('saves no text for a photo without a caption', async () => {
    await engineSendMedia({ ...base, kind: 'image', link: 'https://files.test/a.png', filename: 'a.png' })
    expect(h.inserted[0]).toMatchObject({ content_text: null })
  })
})
