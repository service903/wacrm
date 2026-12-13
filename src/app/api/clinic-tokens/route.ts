// ============================================================
// /api/clinic-tokens - the clinic queue (migration 101)
//   GET   any member: settings and the tokens for a session
//         (?date=YYYY-MM-DD&session=key, default: today's session)
//   POST  agent+: a walk-in gets the next token
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  currentSession,
  indiaNow,
  normalizeQueueSettings,
  TOKEN_COLUMNS,
  takeToken,
  loadQueueSettings,
} from '@/lib/clinic/tokens'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data: row, error } = await supabase.from('clinic_queue_settings').select('*').eq('account_id', accountId).maybeSingle()
    if (error) {
      return NextResponse.json({ error: 'Could not load clinic tokens. Has migration 101 been run in Supabase?' }, { status: 500 })
    }
    const settings = normalizeQueueSettings((row as Record<string, unknown> | null) ?? null)
    const now = indiaNow()
    const url = new URL(request.url)
    const date = DATE_RE.test(url.searchParams.get('date') ?? '') ? url.searchParams.get('date')! : now.date
    const wanted = url.searchParams.get('session')
    const session = settings.sessions.find((s) => s.key === wanted) ?? currentSession(settings, now)
    const { data: tokens } = await supabase
      .from('clinic_tokens')
      .select(TOKEN_COLUMNS)
      .eq('account_id', accountId)
      .eq('session_date', date)
      .eq('session_key', session.key)
      .order('token_no')
    return NextResponse.json({ settings, date, session: session.key, today: now.date, tokens: tokens ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    const settings = await loadQueueSettings(db, accountId)
    const now = indiaNow()
    const date = typeof body.date === 'string' && DATE_RE.test(body.date) ? body.date : now.date
    const session = settings.sessions.find((s) => s.key === body.session) ?? currentSession(settings, now)
    const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    const phone = typeof body.phone === 'string' ? body.phone.replace(/[^\d+ ]/g, '').trim().slice(0, 30) : ''
    if (!name) return NextResponse.json({ error: "Enter the patient's name." }, { status: 400 })
    const res = await takeToken(db, {
      accountId,
      date,
      key: session.key,
      max: settings.max_tokens,
      contactId: null,
      conversationId: null,
      name,
      phone: phone || null,
      source: 'reception',
    })
    if (res.full || !res.token) {
      return NextResponse.json({ error: `All ${settings.max_tokens} tokens for this session are taken.` }, { status: 400 })
    }
    return NextResponse.json({ token: res.token })
  } catch (err) {
    return toErrorResponse(err)
  }
}
