// ============================================================
// /api/compliance - compliance reminders (migration 095)
//   GET   any member: the reminders with their next due date and how
//         many clients get them, plus the latest sends
//   POST  admin+: add a reminder
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { addDays, nextDueDate, parseReminderInput } from '@/lib/compliance/calendar'
import { loadReminderRecipients, type ComplianceReminderRow } from '@/lib/compliance/reminders'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { indiaDate } from '@/lib/invoices/gst'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('compliance_reminders')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
    if (error) {
      return NextResponse.json(
        { error: 'Could not load compliance reminders. Has migration 095 been run in Supabase?' },
        { status: 500 },
      )
    }
    const today = indiaDate()
    const reminders = await Promise.all(
      ((data ?? []) as ComplianceReminderRow[]).map(async (r) => {
        const due = nextDueDate(r, today)
        const people = await loadReminderRecipients(supabase, accountId, r.tag_ids)
        return {
          ...r,
          next_due: due,
          sends_from: due ? (addDays(due, -r.days_before) > today ? addDays(due, -r.days_before) : today) : null,
          recipients: people.length,
        }
      }),
    )
    const { data: sends } = await supabase
      .from('compliance_reminder_sends')
      .select('id, due_date, status, error, updated_at, contact:contacts(name, phone), reminder:compliance_reminders(title)')
      .eq('account_id', accountId)
      .order('updated_at', { ascending: false })
      .limit(50)
    return NextResponse.json({ reminders, sends: sends ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseReminderInput(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    // Written by the server: members can only read this table.
    const { data, error } = await supabaseAdmin()
      .from('compliance_reminders')
      .insert({ account_id: accountId, ...parsed.value })
      .select('*')
      .single()
    if (error) {
      console.error('[compliance] adding a reminder failed:', error)
      return NextResponse.json({ error: 'Could not add the reminder.' }, { status: 500 })
    }
    return NextResponse.json({ reminder: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}
