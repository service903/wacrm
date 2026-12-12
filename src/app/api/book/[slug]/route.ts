// ============================================================
// /api/book/[slug]  PUBLIC booking page API (migration 081)
//   GET   the page's details and free slots (no login)
//   POST  { starts_at, name, phone, email?, note?, company? }
//         books a free slot: creates or finds the contact, alerts
//         staff, sends the WhatsApp confirmation. `company` is a
//         hidden honeypot field that people never fill in.
// ============================================================

import { isFeatureEnabled } from '@/lib/features/features'
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import {
  APPOINTMENT_COLUMNS,
  bookingConflict,
  claimAndSend,
  normalizeSettings,
  notifyStaff,
  BOOKING_COLUMNS,
  type AppointmentRow,
  type BookingSettings,
} from '@/lib/appointments/appointments'
import { freeSlots, isDateString, zonedParts } from '@/lib/appointments/time'
import { normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'

export const dynamic = 'force-dynamic'

async function loadPage(slug: string) {
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) return null
  const db = supabaseAdmin()
  const { data } = await db.from('booking_settings').select(BOOKING_COLUMNS).eq('slug', slug).eq('enabled', true).maybeSingle()
  if (!data) return null
  const settings = normalizeSettings(data as Record<string, unknown>)
  if (isBlocked(await getAccountAccessState(db, settings.account_id))) return null
  // Calendar switched off for this customer's plan (migration 094).
  if (!(await isFeatureEnabled(db, settings.account_id, 'calendar'))) return null
  const { data: account } = await db.from('accounts').select('name').eq('id', settings.account_id).maybeSingle()
  return { db, settings, business: (account as { name?: string } | null)?.name ?? '' }
}

async function busyTimes(db: ReturnType<typeof supabaseAdmin>, s: BookingSettings, now: Date) {
  const until = new Date(now.getTime() + (s.max_days_ahead + 2) * 86_400_000).toISOString()
  let q = db
    .from('appointments')
    .select('starts_at, ends_at')
    .eq('account_id', s.account_id)
    .eq('status', 'booked')
    .gt('ends_at', now.toISOString())
    .lt('starts_at', until)
    .limit(2000)
  if (s.staff_id) q = q.eq('staff_id', s.staff_id)
  const { data } = await q
  return ((data ?? []) as { starts_at: string; ends_at: string }[]).map((r) => ({ start: r.starts_at, end: r.ends_at }))
}

function rules(s: BookingSettings) {
  return {
    timezone: s.timezone,
    slotMinutes: s.slot_minutes,
    bufferMinutes: s.buffer_minutes,
    minNoticeHours: s.min_notice_hours,
    maxDaysAhead: Math.min(s.max_days_ahead, 90),
    workingHours: s.working_hours,
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const limit = checkRateLimit(`book-get:${getClientIp(request)}`, { limit: 60, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const page = await loadPage((await params).slug)
  if (!page) return NextResponse.json({ error: 'This booking page is not available.' }, { status: 404 })
  const { db, settings, business } = page
  const now = new Date()
  const days = freeSlots(rules(settings), await busyTimes(db, settings, now), now)
  return NextResponse.json(
    {
      business,
      title: settings.title,
      description: settings.description,
      timezone: settings.timezone,
      slotMinutes: settings.slot_minutes,
      location: settings.location,
      online: Boolean(settings.meet_link),
      countryCode: settings.country_code,
      days,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

function clean(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : ''
}

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const ip = getClientIp(request)
  const limit = checkRateLimit(`book-post:${ip}`, { limit: 8, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const page = await loadPage((await params).slug)
  if (!page) return NextResponse.json({ error: 'This booking page is not available.' }, { status: 404 })
  const { db, settings } = page

  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
  if (clean(b.company, 200)) return NextResponse.json({ ok: true }) // honeypot: pretend success
  const name = clean(b.name, 120)
  const email = clean(b.email, 254)
  const note = clean(b.note, 1000)
  const phone = normalizeStorePhone(clean(b.phone, 30), settings.country_code)
  if (!name) return NextResponse.json({ error: 'Please enter your name.' }, { status: 400 })
  if (!phone) return NextResponse.json({ error: 'Please enter a valid WhatsApp number.' }, { status: 400 })
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Please enter a valid email or leave it empty.' }, { status: 400 })
  }

  const startsAt = typeof b.starts_at === 'string' ? b.starts_at : ''
  const start = Date.parse(startsAt)
  if (Number.isNaN(start)) return NextResponse.json({ error: 'Pick a time.' }, { status: 400 })
  const startIso = new Date(start).toISOString()
  const now = new Date()
  const date = zonedParts(new Date(start), settings.timezone).date
  const day = isDateString(date) ? freeSlots(rules(settings), await busyTimes(db, settings, now), now, date)[0] : null
  if (!day?.slots.includes(startIso)) {
    return NextResponse.json({ error: 'That time was just taken. Please pick another.' }, { status: 409 })
  }

  let contactId: string | null = null
  try {
    contactId = (await resolveConversationByPhone(db, settings.account_id, phone, name)).contactId
    if (email) await db.from('contacts').update({ email }).eq('id', contactId).is('email', null)
  } catch (err) {
    console.warn('[book] contact not created:', err instanceof Error ? err.message : err)
  }

  const { data, error } = await db
    .from('appointments')
    .insert({
      account_id: settings.account_id,
      title: `Meeting with ${name}`.slice(0, 200),
      notes: note,
      starts_at: startIso,
      ends_at: new Date(start + settings.slot_minutes * 60_000).toISOString(),
      contact_id: contactId,
      staff_id: settings.staff_id,
      location: settings.location,
      meet_link: settings.meet_link,
      source: 'booking_page',
      customer_name: name,
      customer_phone: phone,
      customer_email: email,
    })
    .select(`account_id, ${APPOINTMENT_COLUMNS}`)
    .single()
  if (bookingConflict(error)) {
    return NextResponse.json({ error: 'That time was just taken. Please pick another.' }, { status: 409 })
  }
  if (error || !data) {
    console.error('[book] insert failed:', error)
    return NextResponse.json({ error: 'Could not book right now. Please try again.' }, { status: 500 })
  }
  const appt = data as AppointmentRow & { account_id: string }
  await notifyStaff(db, appt, 'appointment_booked', settings.timezone)
  const whatsapp = settings.confirm_template ? await claimAndSend(db, appt, settings, 'confirm') : false
  return NextResponse.json({ ok: true, startsAt: startIso, whatsapp }, { status: 201 })
}
