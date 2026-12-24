import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * From a chat's "Send invoice" or "Send quotation": the filter that finds
 * that customer's documents (for .or()). Null when the chat is not this
 * account's.
 */
export async function chatDocumentsFilter(db: SupabaseClient, accountId: string, conversationId: string): Promise<string | null> {
  const { data: conv } = await db
    .from('conversations')
    .select('id, contact_id')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle()
  if (!conv) return null
  const c = conv as { id: string; contact_id: string | null }
  const parts = [`conversation_id.eq.${c.id}`]
  if (c.contact_id) {
    parts.push(`contact_id.eq.${c.contact_id}`)
    // Documents typed in by number are not linked to the chat yet: match
    // the last 10 digits of the contact's numbers, whatever spaces or +
    // they were typed with.
    const { data: contact } = await db.from('contacts').select('*').eq('id', c.contact_id).maybeSingle()
    const row = (contact ?? {}) as { phone?: string | null; whatsapp_phone?: string | null }
    for (const p of [row.phone, row.whatsapp_phone]) {
      const d = (p ?? '').replace(/\D/g, '').slice(-10)
      if (d.length === 10) parts.push(`customer_phone.ilike.*${d.split('').join('*')}`)
    }
  }
  return parts.join(',')
}
