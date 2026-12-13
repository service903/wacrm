// /api/clinic-tokens/settings - clinic token settings (admin+, migration 101).
// PUT saves them; { new_tv_link: true } also makes a fresh TV link
// (the old one stops working).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { loadQueueSettings, newDisplayToken, normalizeQueueSettings, parseQueueSettings } from '@/lib/clinic/tokens'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseQueueSettings(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const db = supabaseAdmin()
    const current = await loadQueueSettings(db, accountId)
    const display_token = body.new_tv_link === true || !current.display_token ? newDisplayToken() : current.display_token
    const { data, error } = await db
      .from('clinic_queue_settings')
      .upsert({ account_id: accountId, ...parsed, display_token, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save. Has migration 101 been run in Supabase?' }, { status: 500 })
    return NextResponse.json({ settings: normalizeQueueSettings(data as Record<string, unknown>) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
