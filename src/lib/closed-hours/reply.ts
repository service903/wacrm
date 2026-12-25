// ============================================================
// Sends the closed hours reply (migration 126).
// ============================================================

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { engineSendText } from '@/lib/automations/meta-send'
import { closedPeriod, type ClosedHoursSettings } from './rules'

/**
 * True while the office is closed and the reply is switched on, so the
 * AI auto reply stays quiet. Sends the reply once per contact per closed
 * period. Never throws.
 */
export async function replyIfClosed(args: {
  accountId: string
  conversationId: string
  contactId: string
  call?: boolean
}): Promise<boolean> {
  const { accountId, conversationId, contactId } = args
  try {
    const db = supabaseAdmin()
    const { data, error } = await db.from('closed_hours_settings').select('*').eq('account_id', accountId).maybeSingle()
    if (error) throw error
    const settings = data as ClosedHoursSettings | null
    if (!settings?.enabled || !settings.message) return false
    if (args.call && !settings.reply_to_calls) return false
    const period = closedPeriod(new Date(), settings)
    if (!period) return false
    if (isBlocked(await getAccountAccessState(db, accountId))) return false

    // The unique row is the claim: a second message loses it.
    const claim = { account_id: accountId, contact_id: contactId, period }
    const { error: claimError } = await db.from('closed_hours_replies').insert(claim)
    if (claimError) {
      if (claimError.code !== '23505') throw claimError
      return true
    }
    try {
      const { data: config } = await db.from('whatsapp_config').select('user_id').eq('account_id', accountId).maybeSingle()
      await engineSendText({
        accountId,
        userId: (config as { user_id?: string } | null)?.user_id ?? '',
        conversationId,
        contactId,
        text: settings.message,
      })
    } catch (err) {
      // Not sent: let the next message try again.
      await db.from('closed_hours_replies').delete().eq('contact_id', contactId).eq('period', period)
      throw err
    }
    return true
  } catch (err) {
    console.error('[closed hours] reply failed:', err)
    return false
  }
}
