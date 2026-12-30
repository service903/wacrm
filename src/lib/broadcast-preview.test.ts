import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'

import { pickPreviewContact } from './broadcast-audience'

const none = {} as SupabaseClient

describe('pickPreviewContact', () => {
  it('shows the first row of a CSV upload', async () => {
    const contact = await pickPreviewContact(none, {
      type: 'csv',
      csvContacts: [{ phone: '+15550000001', name: 'First' }, { phone: '+15550000002' }],
    })
    expect(contact).toMatchObject({ name: 'First', phone: '+15550000001' })
  })

  it('is empty when nobody is chosen', async () => {
    expect(await pickPreviewContact(none, { type: 'tags', tagIds: [] })).toBeNull()
    expect(await pickPreviewContact(none, { type: 'csv' })).toBeNull()
  })
})
