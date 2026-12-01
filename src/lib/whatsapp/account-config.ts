import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'

/**
 * The account's WhatsApp number id + decrypted token, for server-side
 * calls that don't go through the send-message core (calls, payment
 * lookups). Null when WhatsApp isn't connected.
 */
export async function loadAccountWhatsApp(
  accountId: string,
): Promise<{ phoneNumberId: string; accessToken: string } | null> {
  const { data } = await supabaseAdmin()
    .from('whatsapp_config')
    .select('phone_number_id, access_token')
    .eq('account_id', accountId)
    .limit(1)
    .maybeSingle()
  if (!data?.phone_number_id || !data.access_token) return null
  try {
    return { phoneNumberId: data.phone_number_id as string, accessToken: decrypt(data.access_token as string) }
  } catch {
    return null
  }
}
