// ============================================================
// /api/deals/status-settings - "What's my status?" (migration 086)
//   GET  any member: the settings and the last customer updates
//   PUT  admin+
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { normalizeStatusSettings, parseStatusSettings } from '@/lib/deals/status'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase.from('status_settings').select('*').eq('account_id', accountId).maybeSingle()
    if (error) {
      return NextResponse.json(
        { error: 'Could not load customer updates. Has migration 086 been run in Supabase?' },
        { status: 500 },
      )
    }
    const { data: recent } = await supabase
      .from('deal_status_updates')
      .select('id, created_at, outcome, error, done_at, deal:deals(title), stage:pipeline_stages(name, customer_label)')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(10)
    return NextResponse.json({
      settings: normalizeStatusSettings((data as Record<string, unknown> | null) ?? null, accountId),
      recent: recent ?? [],
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseStatusSettings(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    // Written by the server: members can only read this table.
    const { data, error } = await supabaseAdmin()
      .from('status_settings')
      .upsert({ account_id: accountId, ...parsed.settings, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
      .select('*')
      .single()
    if (error) {
      console.error('[status] saving settings failed:', error)
      return NextResponse.json({ error: 'Could not save customer updates.' }, { status: 500 })
    }
    return NextResponse.json({ settings: normalizeStatusSettings(data as Record<string, unknown>, accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
