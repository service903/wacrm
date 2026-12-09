// ============================================================
// /api/appointments (migration 081)
//   GET  ?from=&to= (ISO) | &contact_id= | &deal_id=   (any member)
//   POST { title, starts_at, ends_at, contact_id?, deal_id?, staff_id?,
//          location?, meet_link?, notes?, whatsapp_updates? } (agent+)
//        sends the WhatsApp confirmation when a template is set
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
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

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const contactId = uuidOrNull(url.searchParams.get('contact_id'))
    const dealId = uuidOrNull(url.searchParams.get('deal_id'))
    const db = supabaseAdmin()
    let q = db.from('appointments').select(SELECT).eq('account_id', accountId)
    if (contactId || dealId) {
      if (contactId) q = q.eq('contact_id', contactId)
      if (dealId) q = q.eq('deal_id', dealId)
      q = q.order('starts_at', { ascending: false }).limit(100)
    } else {
      const from = Date.parse(url.searchParams.get('from') ?? '')
      const to = Date.parse(url.searchParams.get('to') ?? '')
      if (Number.isNaN(from) || Number.isNaN(to) || to <= from || to - from > 62 * 86_400_000) {
        return NextResponse.json({ error: 'Invalid date range.' }, { status: 400 })
      }
      q = q
        .lt('starts_at', new Date(to).toISOString())
        .gt('ends_at', new Date(from).toISOString())
        .order('starts_at', { ascending: true })
        .limit(1000)
    }
    const { data, error } = await q
    if (error) throw error
    return NextResponse.json({ appointments: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const input = parseAppointmentInput(body, false)
    const db = supabaseAdmin()
    await checkAppointmentLinks(db, accountId, input)

    const { data, error } = await db
      .from('appointments')
      .insert({
        ...input,
        staff_id: 'staff_id' in input ? input.staff_id : userId,
        account_id: accountId,
        created_by: userId,
        source: 'staff',
      })
      .select(`account_id, ${APPOINTMENT_COLUMNS}`)
      .single()
    const conflict = bookingConflict(error)
    if (conflict) throw conflict
    if (error) throw error
    const appt = data as AppointmentRow & { account_id: string }

    const settings = await loadBookingSettings(db, accountId)
    if (appt.staff_id && appt.staff_id !== userId) {
      await notifyStaff(db, appt, 'appointment_booked', settings?.timezone ?? 'Asia/Kolkata')
    }
    let whatsapp: 'sent' | 'skipped' = 'skipped'
    if (appt.whatsapp_updates && settings?.confirm_template && Date.parse(appt.starts_at) > Date.now()) {
      whatsapp = (await claimAndSend(db, appt, settings, 'confirm')) ? 'sent' : 'skipped'
    }
    const { data: full } = await db.from('appointments').select(SELECT).eq('id', appt.id).single()
    return NextResponse.json({ appointment: full, whatsapp }, { status: 201 })
  } catch (err) {
    if (err instanceof AppointmentError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
