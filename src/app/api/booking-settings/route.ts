// ============================================================
// /api/booking-settings (migration 081)
//   GET  this account's booking page settings, or suggested defaults
//        when none are saved yet (any member)
//   PUT  save them (admin)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { AppointmentError, loadBookingSettings, slugify, uuidOrNull } from '@/lib/appointments/appointments'
import { cleanWorkingHours, isValidTimeZone } from '@/lib/appointments/time'

const SLUG_RE = /^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/

export async function GET() {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const saved = await loadBookingSettings(db, accountId)
    if (saved) return NextResponse.json({ settings: saved, saved: true })
    const { data: account } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
    const name = (account as { name?: string } | null)?.name ?? ''
    return NextResponse.json({
      saved: false,
      settings: {
        enabled: false,
        slug: slugify(name),
        title: name ? `Book a meeting with ${name}` : 'Book a meeting',
        description: '',
        timezone: 'Asia/Kolkata',
        slot_minutes: 30,
        buffer_minutes: 0,
        min_notice_hours: 2,
        max_days_ahead: 30,
        working_hours: cleanWorkingHours({
          mon: [['09:00', '18:00']],
          tue: [['09:00', '18:00']],
          wed: [['09:00', '18:00']],
          thu: [['09:00', '18:00']],
          fri: [['09:00', '18:00']],
          sat: [['09:00', '13:00']],
          sun: [],
        }),
        location: '',
        meet_link: '',
        staff_id: userId,
        country_code: '91',
        confirm_template: null,
        confirm_language: null,
        reminder_template: null,
        reminder_language: null,
        remind_day_before: true,
        remind_hour_before: true,
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

function int(v: unknown, min: number, max: number, label: string): number {
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > max) throw new AppointmentError(`${label} must be between ${min} and ${max}.`)
  return n
}

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : ''
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const slug = str(b.slug, 40).toLowerCase()
    if (!SLUG_RE.test(slug)) {
      throw new AppointmentError('The page address can use small letters, numbers and dashes (3 to 40 characters).')
    }
    const timezone = str(b.timezone, 60) || 'Asia/Kolkata'
    if (!isValidTimeZone(timezone)) throw new AppointmentError('Unknown time zone.')
    const meetLink = str(b.meet_link, 500)
    if (meetLink && !/^https:\/\/\S+$/i.test(meetLink)) throw new AppointmentError('The meeting link must start with https://')
    const db = supabaseAdmin()

    let staffId = b.staff_id === null || b.staff_id === '' ? null : uuidOrNull(b.staff_id)
    if (!staffId) staffId = userId
    const { data: member } = await db.from('profiles').select('user_id').eq('user_id', staffId).eq('account_id', accountId).maybeSingle()
    if (!member) throw new AppointmentError('That person is not a member of this business.')

    const template = (v: unknown) => str(v, 512) || null
    const row = {
      account_id: accountId,
      enabled: b.enabled === true,
      slug,
      title: str(b.title, 120),
      description: str(b.description, 1000),
      timezone,
      slot_minutes: int(b.slot_minutes, 10, 480, 'Slot length'),
      buffer_minutes: int(b.buffer_minutes ?? 0, 0, 240, 'Gap between meetings'),
      min_notice_hours: int(b.min_notice_hours ?? 0, 0, 720, 'Minimum notice'),
      max_days_ahead: int(b.max_days_ahead ?? 30, 1, 365, 'Days ahead'),
      working_hours: cleanWorkingHours(b.working_hours),
      location: str(b.location, 300),
      meet_link: meetLink,
      staff_id: staffId,
      country_code: (str(b.country_code, 4).replace(/\D/g, '') || '91').slice(0, 4),
      confirm_template: template(b.confirm_template),
      confirm_language: template(b.confirm_language),
      reminder_template: template(b.reminder_template),
      reminder_language: template(b.reminder_language),
      remind_day_before: b.remind_day_before !== false,
      remind_hour_before: b.remind_hour_before !== false,
      updated_at: new Date().toISOString(),
    }
    const { error } = await db.from('booking_settings').upsert(row, { onConflict: 'account_id' })
    if (error?.code === '23505') throw new AppointmentError('That page address is taken. Try another.', 409)
    if (error) throw error
    return NextResponse.json({ settings: await loadBookingSettings(db, accountId), saved: true })
  } catch (err) {
    if (err instanceof AppointmentError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
