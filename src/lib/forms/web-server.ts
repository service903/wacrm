// The form behind a web link, only while it may be shown to the public.

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { isFeatureEnabled } from '@/lib/features/features'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { validateDefinition, type FormDefinition } from '@/lib/forms/definition'

export async function loadWebForm(token: string) {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null
  const db = supabaseAdmin()
  const { data } = await db.from('crm_forms').select('id, account_id, name, definition').eq('web_token', token).maybeSingle()
  if (!data) return null
  const form = data as { id: string; account_id: string; name: string; definition: FormDefinition }
  if (!validateDefinition(form.definition).ok) return null
  if (isBlocked(await getAccountAccessState(db, form.account_id))) return null
  if (!(await isFeatureEnabled(db, form.account_id, 'flows'))) return null
  const { data: account } = await db.from('accounts').select('name').eq('id', form.account_id).maybeSingle()
  return { db, form, business: (account as { name?: string } | null)?.name ?? '' }
}
