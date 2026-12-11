// /api/checklists/settings - document reminders (admin+, migration 087).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { normalizeChecklistSettings, parseChecklistSettings } from '@/lib/documents/checklists'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const parsed = parseChecklistSettings((await request.json().catch(() => ({}))) as Record<string, unknown>)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('checklist_settings')
      .upsert({ account_id: accountId, ...parsed, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
      .select('*')
      .single()
    if (error) return NextResponse.json({ error: 'Could not save the reminder settings.' }, { status: 500 })
    return NextResponse.json({ settings: normalizeChecklistSettings(data as Record<string, unknown>) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
