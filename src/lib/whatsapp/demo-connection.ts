import type { SupabaseClient } from '@supabase/supabase-js'

import { encrypt } from '@/lib/whatsapp/encryption'
import {
  DEMO_ACCESS_TOKEN,
  DEMO_PHONE_PREFIX,
  demoPhoneNumberId,
  isDemoPhoneNumberId,
} from '@/lib/whatsapp/demo-whatsapp'

export class DemoModeError extends Error {}

/**
 * Platform admin only: give a demo account a pretend WhatsApp
 * connection. Refuses when the account already has a real number, so
 * demo mode can never be switched on over a customer's WhatsApp.
 */
export async function enableDemoWhatsApp(db: SupabaseClient, accountId: string): Promise<void> {
  const [{ data: account }, { data: existing }] = await Promise.all([
    db.from('accounts').select('id, owner_user_id').eq('id', accountId).maybeSingle(),
    db.from('whatsapp_config').select('phone_number_id').eq('account_id', accountId).maybeSingle(),
  ])
  if (!account) throw new DemoModeError('Account not found.')
  if (existing && !isDemoPhoneNumberId(existing.phone_number_id as string)) {
    throw new DemoModeError(
      'This account has a real WhatsApp number connected. Demo mode is only for demo companies.',
    )
  }
  if (existing) return
  if (!account.owner_user_id) throw new DemoModeError('This account has no owner.')

  const now = new Date().toISOString()
  const { error } = await db.from('whatsapp_config').insert({
    account_id: accountId,
    user_id: account.owner_user_id,
    phone_number_id: demoPhoneNumberId(accountId),
    waba_id: `${DEMO_PHONE_PREFIX}waba-${accountId.replace(/-/g, '').slice(0, 12)}`,
    access_token: encrypt(DEMO_ACCESS_TOKEN),
    status: 'connected',
    connected_at: now,
    registered_at: now,
  })
  if (error) throw new Error(error.message)
}

/** Remove the pretend connection. A real connection is never touched. */
export async function disableDemoWhatsApp(db: SupabaseClient, accountId: string): Promise<void> {
  const { error } = await db
    .from('whatsapp_config')
    .delete()
    .eq('account_id', accountId)
    .like('phone_number_id', `${DEMO_PHONE_PREFIX}%`)
  if (error) throw new Error(error.message)
}
