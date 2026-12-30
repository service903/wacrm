import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { isOptOutTagName } from '@/lib/broadcast-audience'

import { addContactTagIfAbsent } from '@/lib/contacts/tag-write'

import { optOutIntent } from './opt-out'

vi.mock('@/lib/contacts/tag-write', () => ({ addContactTagIfAbsent: vi.fn(async () => true) }))

describe('isOptOutTagName', () => {
  it('knows the WhatsApp spellings of an opt out tag', () => {
    expect(isOptOutTagName('WhatsApp Opt-Out')).toBe(true)
    expect(isOptOutTagName('WhatsApp opted out')).toBe(true)
    expect(isOptOutTagName('WhatsApp')).toBe(false)
  })
})

describe('optOutIntent', () => {
  it('reads STOP and START as whole messages', () => {
    expect(optOutIntent('STOP')).toBe('stop')
    expect(optOutIntent(' Unsubscribe. ')).toBe('stop')
    expect(optOutIntent('Start')).toBe('start')
  })

  it('leaves ordinary sentences alone', () => {
    expect(optOutIntent('please stop by at 5')).toBeNull()
    expect(optOutIntent('when do we start?')).toBeNull()
    expect(optOutIntent('')).toBeNull()
  })
})

describe('applyOptOut', () => {
  it('"Stop messages" adds the tag that broadcasts leave out', async () => {
    const { applyOptOut } = await import('./opt-out')
    const tagged = vi.mocked(addContactTagIfAbsent)
    const db = {
      from: () => ({
        select: () => ({ eq: async () => ({ data: [{ id: 't1', name: 'VIP' }, { id: 't2', name: 'opted-out' }], error: null }) }),
      }),
    } as unknown as SupabaseClient
    await applyOptOut(db, { accountId: 'a', contactId: 'c', ownerUserId: 'u', text: 'Stop messages' })
    expect(tagged).toHaveBeenCalledWith(db, { accountId: 'a', contactId: 'c', tagId: 't2' })
  })
})
