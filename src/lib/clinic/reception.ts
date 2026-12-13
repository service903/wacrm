// Reception actions on clinic tokens (migration 101). Server only.

import type { SupabaseClient } from '@supabase/supabase-js'

import { sendQueueAlerts, sendTurnAlert, TOKEN_COLUMNS, type ClinicToken, type TokenStatus } from './tokens'

export type TokenAction = 'arrived' | 'call' | 'done' | 'skip' | 'cancel'

const ALLOWED_FROM: Record<TokenAction, TokenStatus[]> = {
  arrived: ['booked', 'skipped'],
  call: ['booked', 'arrived', 'skipped'],
  done: ['called'],
  skip: ['booked', 'arrived', 'called'],
  cancel: ['booked', 'arrived', 'skipped'],
}

export function isTokenAction(v: unknown): v is TokenAction {
  return typeof v === 'string' && v in ALLOWED_FROM
}

/** Applies one action. Calling a patient finishes whoever is with the doctor. */
export async function applyTokenAction(db: SupabaseClient, token: ClinicToken, action: TokenAction): Promise<{ error?: string }> {
  if (!ALLOWED_FROM[action].includes(token.status)) return { error: 'That token has already moved on. Refresh the list.' }
  const now = new Date().toISOString()
  if (action === 'call') {
    await db
      .from('clinic_tokens')
      .update({ status: 'done', done_at: now, updated_at: now })
      .eq('account_id', token.account_id)
      .eq('session_date', token.session_date)
      .eq('session_key', token.session_key)
      .eq('status', 'called')
    const { data } = await db
      .from('clinic_tokens')
      .update({ status: 'called', called_at: now, updated_at: now })
      .eq('id', token.id)
      .in('status', ALLOWED_FROM.call)
      .select(TOKEN_COLUMNS)
      .maybeSingle()
    if (!data) return { error: 'That token has already moved on. Refresh the list.' }
    await sendTurnAlert(db, data as ClinicToken)
  } else {
    const status: TokenStatus = action === 'arrived' ? 'arrived' : action === 'done' ? 'done' : action === 'skip' ? 'skipped' : 'cancelled'
    const { data } = await db
      .from('clinic_tokens')
      .update({ status, updated_at: now, ...(status === 'done' ? { done_at: now } : {}) })
      .eq('id', token.id)
      .in('status', ALLOWED_FROM[action])
      .select('id')
      .maybeSingle()
    if (!data) return { error: 'That token has already moved on. Refresh the list.' }
  }
  await sendQueueAlerts(db, token.account_id, token.session_date, token.session_key)
  return {}
}
