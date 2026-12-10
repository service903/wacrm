// ============================================================
// /api/invoices/reminder-settings - payment reminders (migration 085)
//   GET  any member: the settings, plus the pay page address so the
//        screen can build the suggested template's button
//   PUT  admin+
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { normalizeReminderSettings, parseReminderSettings, payPageUrl } from '@/lib/invoices/reminders'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('payment_reminder_settings')
      .select('*')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) {
      return NextResponse.json(
        { error: 'Could not load payment reminders. Has migration 085 been run in Supabase?' },
        { status: 500 },
      )
    }
    const example = payPageUrl('TOKEN')
    return NextResponse.json({
      settings: normalizeReminderSettings((data as Record<string, unknown> | null) ?? null, accountId),
      payBase: example ? example.replace(/TOKEN$/, '') : null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseReminderSettings(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    // Written by the server: members can only read this table.
    const { data, error } = await supabaseAdmin()
      .from('payment_reminder_settings')
      .upsert({ account_id: accountId, ...parsed.settings, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
      .select('*')
      .single()
    if (error) {
      console.error('[reminders] saving settings failed:', error)
      return NextResponse.json({ error: 'Could not save payment reminders.' }, { status: 500 })
    }
    return NextResponse.json({ settings: normalizeReminderSettings(data as Record<string, unknown>, accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
