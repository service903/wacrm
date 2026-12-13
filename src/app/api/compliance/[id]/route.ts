// ============================================================
// /api/compliance/[id] - one compliance reminder (migration 095)
//   PATCH   admin+: save the whole reminder
//   DELETE  admin+: remove it (its send log goes with it)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { parseReminderInput } from '@/lib/compliance/calendar'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Reminder not found.' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseReminderInput(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabaseAdmin()
      .from('compliance_reminders')
      .update({ ...parsed.value, last_error: null, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .select('*')
      .maybeSingle()
    if (error) {
      console.error('[compliance] saving a reminder failed:', error)
      return NextResponse.json({ error: 'Could not save the reminder.' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Reminder not found.' }, { status: 404 })
    return NextResponse.json({ reminder: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Reminder not found.' }, { status: 404 })
    const { error } = await supabaseAdmin().from('compliance_reminders').delete().eq('id', id).eq('account_id', accountId)
    if (error) {
      console.error('[compliance] removing a reminder failed:', error)
      return NextResponse.json({ error: 'Could not remove the reminder.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
