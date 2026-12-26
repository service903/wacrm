import type { SupabaseClient } from '@supabase/supabase-js'

/** The customer and project must be this account's own. */
export async function ownLinks(db: SupabaseClient, accountId: string, e: { contact_id: string | null; project_id: string | null }): Promise<boolean> {
  for (const [table, id] of [['contacts', e.contact_id], ['projects', e.project_id]] as const) {
    if (!id) continue
    const { data } = await db.from(table).select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) return false
  }
  return true
}
