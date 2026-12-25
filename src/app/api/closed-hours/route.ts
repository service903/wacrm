// ============================================================
// /api/closed-hours - the closed hours reply settings (admin+).
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { DEFAULT_SETTINGS, defaultMessage, parseSettings } from '@/lib/closed-hours/rules'

const COLUMNS = 'enabled, days, start_time, end_time, time_zone, message, reply_to_calls, holidays'

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const { data, error } = await db.from('closed_hours_settings').select(COLUMNS).eq('account_id', accountId).maybeSingle()
    if (error) return NextResponse.json({ error: 'Could not load office hours.' }, { status: 500 })
    if (data) return NextResponse.json({ settings: data })
    const { data: account } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
    const name = (account as { name?: string } | null)?.name ?? ''
    return NextResponse.json({ settings: { ...DEFAULT_SETTINGS, message: defaultMessage(name) } })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const parsed = parseSettings((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('closed_hours_settings')
      .upsert({ account_id: accountId, ...parsed.settings, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) return NextResponse.json({ error: 'Could not save office hours.' }, { status: 500 })
    return NextResponse.json({ settings: parsed.settings })
  } catch (err) {
    return toErrorResponse(err)
  }
}
