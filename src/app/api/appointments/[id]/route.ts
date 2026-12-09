// ============================================================
// /api/appointments/[id] (migration 081)
//   PATCH  any fields, status (agent+). A new time re-arms the
//          reminders and sends a fresh confirmation.
//   DELETE (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  APPOINTMENT_COLUMNS,
  AppointmentError,
  bookingConflict,
  checkAppointmentLinks,
  claimAndSend,
  loadBookingSettings,
  notifyStaff,
  parseAppointmentInput,
  uuidOrNull,
  type AppointmentRow,
} from '@/lib/appointments/appointments'

const SELECT = `${APPOINTMENT_COLUMNS}, contact:contacts(id, name, phone), deal:deals(id, title)`

function errorResponse(err: unknown) {
  if (err instanceof AppointmentError) return NextResponse.json({ error: err.message }, { status: err.status })
  return toErrorResponse(err)
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) throw new AppointmentError('Not found.', 404)
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const input = parseAppointmentInput(body, true)
    const db = supabaseAdmin()

    const { data: current } = await db
      .from('appointments')
      .select(`account_id, ${APPOINTMENT_COLUMNS}`)
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!current) throw new AppointmentError('Not found.', 404)
    const before = current as AppointmentRow & { account_id: string }

    const starts = input.starts_at ?? before.starts_at
    const ends = input.ends_at ?? before.ends_at
    if (Date.parse(ends) <= Date.parse(starts)) throw new AppointmentError('The end must be after the start.')
    await checkAppointmentLinks(db, accountId, input)

    const moved = starts !== before.starts_at
    const patch: Record<string, unknown> = { ...input, updated_at: new Date().toISOString() }
    if (moved || (input.status === 'booked' && before.status !== 'booked')) {
      Object.assign(patch, {
        staff_reminded_at: null,
        day_reminder_sent_at: null,
        hour_reminder_sent_at: null,
        confirm_sent_at: null,
        last_message_error: null,
      })
    }
    const { data, error } = await db
      .from('appointments')
      .update(patch)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(`account_id, ${APPOINTMENT_COLUMNS}`)
      .single()
    const conflict = bookingConflict(error)
    if (conflict) throw conflict
    if (error) throw error
    const appt = data as AppointmentRow & { account_id: string }

    const settings = await loadBookingSettings(db, accountId)
    if (input.staff_id && input.staff_id !== before.staff_id && input.staff_id !== userId) {
      await notifyStaff(db, appt, 'appointment_booked', settings?.timezone ?? 'Asia/Kolkata')
    }
    let whatsapp: 'sent' | 'skipped' = 'skipped'
    if (
      'confirm_sent_at' in patch &&
      appt.status === 'booked' &&
      appt.whatsapp_updates &&
      settings?.confirm_template &&
      Date.parse(appt.starts_at) > Date.now()
    ) {
      whatsapp = (await claimAndSend(db, appt, settings, 'confirm')) ? 'sent' : 'skipped'
    }
    const { data: full } = await db.from('appointments').select(SELECT).eq('id', id).single()
    return NextResponse.json({ appointment: full, whatsapp })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) throw new AppointmentError('Not found.', 404)
    const { error } = await supabaseAdmin().from('appointments').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
