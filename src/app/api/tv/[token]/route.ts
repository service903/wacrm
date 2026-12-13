// /api/tv/[token] - public: what the waiting room TV shows (migration 101).
// Only token numbers, never names or phone numbers.

import { NextResponse } from 'next/server'

import { currentSession, indiaNow, normalizeQueueSettings, sessionLabel, waitingOrder, type ClinicToken } from '@/lib/clinic/tokens'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ token: string }> }

export async function GET(_request: Request, { params }: Ctx) {
  const { token } = await params
  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const db = supabaseAdmin()
  const { data: row } = await db.from('clinic_queue_settings').select('*').eq('display_token', token).maybeSingle()
  const r = row as (Record<string, unknown> & { account_id: string }) | null
  if (!r || r.enabled !== true) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const settings = normalizeQueueSettings(r)
  const now = indiaNow()
  const session = currentSession(settings, now)
  const { data: acc } = await db.from('accounts').select('name').eq('id', r.account_id).maybeSingle()
  const { data } = await db
    .from('clinic_tokens')
    .select('id, token_no, status')
    .eq('account_id', r.account_id)
    .eq('session_date', now.date)
    .eq('session_key', session.key)
  const tokens = (data ?? []) as Pick<ClinicToken, 'id' | 'token_no' | 'status'>[]
  const serving = tokens.find((t) => t.status === 'called')?.token_no ?? null
  const waiting = waitingOrder(tokens)
  return NextResponse.json(
    {
      clinic: (acc as { name?: string } | null)?.name ?? '',
      session: sessionLabel(now.date, session, now).label,
      serving,
      next: waiting.slice(0, 5).map((t) => t.token_no),
      waiting: waiting.length,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
