import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * The contact a new invoice or quotation belongs to: the chat's contact,
 * or the one chosen in the form. "missing" when the chat or contact is
 * not in this account.
 */
export async function documentContact(
  db: SupabaseClient,
  accountId: string,
  link: { conversationId: string | null; contactId: string | null },
): Promise<{ contactId: string | null } | { missing: string }> {
  if (link.conversationId) {
    const { data } = await db
      .from('conversations')
      .select('id, contact_id')
      .eq('id', link.conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!data) return { missing: 'Chat not found.' }
    return { contactId: (data.contact_id as string | null) ?? null }
  }
  if (!link.contactId) return { contactId: null }
  const { data } = await db.from('contacts').select('id').eq('id', link.contactId).eq('account_id', accountId).maybeSingle()
  return data ? { contactId: link.contactId } : { missing: 'Contact not found.' }
}
