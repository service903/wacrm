import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { chatDocumentsFilter } from './chat-filter'

function db(rows: Record<string, unknown>) {
  const asked: string[] = []
  const from = (table: string) => {
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => {
        asked.push(`${table}.${c}=${v}`)
        return q
      },
      maybeSingle: async () => ({ data: rows[table] ?? null }),
    }
    return q
  }
  return { client: { from } as unknown as SupabaseClient, asked }
}

describe('chatDocumentsFilter', () => {
  it('finds documents of the chat, the contact and their numbers', async () => {
    const d = db({ conversations: { id: 'c1', contact_id: 'p1' }, contacts: { phone: '+91 98765 43210', whatsapp_phone: '123' } })
    expect(await chatDocumentsFilter(d.client, 'a1', 'c1')).toBe(
      'conversation_id.eq.c1,contact_id.eq.p1,customer_phone.ilike.*9*8*7*6*5*4*3*2*1*0',
    )
    expect(d.asked).toContain('conversations.account_id=a1')
  })
  it('gives nothing for a chat of another account', async () => {
    expect(await chatDocumentsFilter(db({}).client, 'a1', 'c1')).toBeNull()
  })
})
