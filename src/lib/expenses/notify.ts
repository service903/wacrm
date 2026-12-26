// Tells the right people about a claim: the bell and their phone.

import type { SupabaseClient } from '@supabase/supabase-js'

import { sendPushToAccount } from '@/lib/notifications/web-push'

export async function tellAboutClaim(db: SupabaseClient, accountId: string, userIds: string[], title: string, body: string) {
  try {
    for (const userId of userIds) {
      const payload = { title: title.slice(0, 250), body: body.slice(0, 500) }
      await db.from('notifications').insert({ account_id: accountId, user_id: userId, type: 'expense_claim', ...payload })
      await sendPushToAccount(db, { accountId, userId, payload: { ...payload, url: '/expenses', conversationId: 'expense-claim' } })
    }
  } catch (err) {
    console.error('[expenses] could not send the notice:', err)
  }
}

export async function adminIds(db: SupabaseClient, accountId: string, except: string): Promise<string[]> {
  const { data } = await db.from('profiles').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin'])
  return ((data ?? []) as { user_id: string }[]).map((p) => p.user_id).filter((u) => u !== except)
}
