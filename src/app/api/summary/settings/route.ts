// ============================================================
// /api/summary/settings - daily owner summary (migration 090)
//   GET   settings, today's figures (a preview) and the CRM address
//   PUT   admin+: save settings
//   POST  admin+: { action: "test" } send the summary now
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  collectSummary,
  crmDashboardUrl,
  loadSummarySettings,
  parseSummarySettings,
  sendSummary,
  summaryValues,
} from '@/lib/summary/daily-summary'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { error } = await supabase.from('daily_summary_settings').select('account_id').limit(1)
    if (error) return NextResponse.json({ error: 'Could not load. Has migration 090 been run in Supabase?' }, { status: 500 })
    const db = supabaseAdmin()
    const [settings, summary] = await Promise.all([loadSummarySettings(db, accountId), collectSummary(db, accountId)])
    return NextResponse.json({ settings, preview: summaryValues(summary), crmUrl: crmDashboardUrl() })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const parsed = parseSummarySettings((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('daily_summary_settings')
      .upsert({ account_id: accountId, ...parsed, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    return NextResponse.json({ settings: await loadSummarySettings(supabaseAdmin(), accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (body.action !== 'test') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    const db = supabaseAdmin()
    const settings = await loadSummarySettings(db, accountId)
    const problem = await sendSummary(db, accountId, settings)
    if (problem) return NextResponse.json({ error: problem }, { status: 400 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
