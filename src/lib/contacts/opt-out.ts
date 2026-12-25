// ============================================================
// STOP and START on WhatsApp. STOP tags the contact "opted-out",
// which broadcasts and scheduled automations leave out; START takes
// the tag off again.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { isOptOutTagName } from '@/lib/broadcast-audience'
import { addContactTagIfAbsent } from '@/lib/contacts/tag-write'

const STOP_WORDS = new Set(['stop', 'unsubscribe', 'stop messages'])
const START_WORDS = new Set(['start', 'subscribe'])

/** Only the whole message counts, so "please stop by" is left alone. */
export function optOutIntent(text: string): 'stop' | 'start' | null {
  const word = text.trim().toLowerCase().replace(/[.!]+$/, '').replace(/\s+/g, ' ')
  return STOP_WORDS.has(word) ? 'stop' : START_WORDS.has(word) ? 'start' : null
}

/** Never throws: it runs inside the webhook. */
export async function applyOptOut(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; ownerUserId: string; text: string },
): Promise<void> {
  const intent = optOutIntent(args.text)
  if (!intent) return
  try {
    const { data, error } = await db.from('tags').select('id, name').eq('account_id', args.accountId)
    if (error) throw new Error(error.message)
    const optOut = ((data ?? []) as { id: string; name: string }[]).filter((t) => isOptOutTagName(t.name))

    if (intent === 'start') {
      if (optOut.length === 0) return
      await db.from('contact_tags').delete().eq('contact_id', args.contactId).in('tag_id', optOut.map((t) => t.id))
      return
    }

    let tagId = optOut[0]?.id
    if (!tagId) {
      const { data: made, error: makeErr } = await db
        .from('tags')
        .insert({ account_id: args.accountId, user_id: args.ownerUserId, name: 'opted-out', color: '#ef4444' })
        .select('id')
        .single()
      if (makeErr) throw new Error(makeErr.message)
      tagId = (made as { id: string }).id
    }
    await addContactTagIfAbsent(db, { accountId: args.accountId, contactId: args.contactId, tagId })
  } catch (err) {
    console.error('[opt-out] failed:', err)
  }
}
