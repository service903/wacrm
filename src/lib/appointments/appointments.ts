// ============================================================
// Appointments (migration 081). Server only.
//
//   parseAppointmentInput   checks a create/update body
//   createAppointment       saves one (staff or booking page), alerts
//                           staff, sends the WhatsApp confirmation
//   sendAppointmentWhatsApp confirmation / reminder via a template
//   runAppointmentReminders the 5 minute job: staff alert 30 minutes
//                           before, customer reminders a day and an
//                           hour before
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { cleanWorkingHours, formatWhen, isValidTimeZone, type WorkingHours } from './time'

export const APPOINTMENT_COLUMNS =
  'id, title, notes, starts_at, ends_at, contact_id, deal_id, staff_id, location, meet_link, status, source, customer_name, customer_phone, customer_email, whatsapp_updates, created_by, confirm_sent_at, day_reminder_sent_at, hour_reminder_sent_at, last_message_error, created_at, updated_at'

export const BOOKING_COLUMNS =
  'account_id, enabled, slug, title, description, timezone, slot_minutes, buffer_minutes, min_notice_hours, max_days_ahead, working_hours, location, meet_link, staff_id, country_code, confirm_template, confirm_language, reminder_template, reminder_language, remind_day_before, remind_hour_before'

export const STATUSES = ['booked', 'done', 'no_show', 'cancelled'] as const
export type AppointmentStatus = (typeof STATUSES)[number]

export class AppointmentError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'AppointmentError'
    this.status = status
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const uuidOrNull = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null)

export interface BookingSettings {
  account_id: string
  enabled: boolean
  slug: string
  title: string
  description: string
  timezone: string
  slot_minutes: number
  buffer_minutes: number
  min_notice_hours: number
  max_days_ahead: number
  working_hours: WorkingHours
  location: string
  meet_link: string
  staff_id: string | null
  country_code: string
  confirm_template: string | null
  confirm_language: string | null
  reminder_template: string | null
  reminder_language: string | null
  remind_day_before: boolean
  remind_hour_before: boolean
}

export interface AppointmentRow {
  id: string
  account_id?: string
  title: string
  notes: string
  starts_at: string
  ends_at: string
  contact_id: string | null
  deal_id: string | null
  staff_id: string | null
  location: string
  meet_link: string
  status: AppointmentStatus
  source: 'staff' | 'booking_page'
  customer_name: string
  customer_phone: string
  customer_email: string
  whatsapp_updates: boolean
  created_by: string | null
  confirm_sent_at: string | null
  day_reminder_sent_at: string | null
  hour_reminder_sent_at: string | null
  last_message_error: string | null
}

export interface AppointmentInput {
  title?: string
  notes?: string
  starts_at?: string
  ends_at?: string
  contact_id?: string | null
  deal_id?: string | null
  staff_id?: string | null
  location?: string
  meet_link?: string
  status?: AppointmentStatus
  whatsapp_updates?: boolean
}

function text(v: unknown, max: number, label: string): string {
  const s = typeof v === 'string' ? v.trim() : ''
  if (s.length > max) throw new AppointmentError(`${label} is too long.`)
  return s
}

/** Checks a create (partial = false) or update body. */
export function parseAppointmentInput(body: Record<string, unknown>, partial: boolean): AppointmentInput {
  const out: AppointmentInput = {}
  if ('title' in body || !partial) {
    const title = text(body.title, 200, 'The title').replace(/\s+/g, ' ')
    if (!title) throw new AppointmentError('Give the appointment a title.')
    out.title = title
  }
  if ('notes' in body) out.notes = text(body.notes, 2000, 'The notes')
  if ('location' in body) out.location = text(body.location, 300, 'The place')
  if ('meet_link' in body) {
    const link = text(body.meet_link, 500, 'The link')
    if (link && !/^https:\/\/\S+$/i.test(link)) throw new AppointmentError('The meeting link must start with https://')
    out.meet_link = link
  }
  for (const key of ['starts_at', 'ends_at'] as const) {
    if (key in body || !partial) {
      const v = body[key]
      if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) throw new AppointmentError('Pick a valid date and time.')
      out[key] = new Date(v).toISOString()
    }
  }
  if (out.starts_at && out.ends_at) {
    const len = Date.parse(out.ends_at) - Date.parse(out.starts_at)
    if (len <= 0) throw new AppointmentError('The end must be after the start.')
    if (len > 24 * 3_600_000) throw new AppointmentError('An appointment can last up to 24 hours.')
  }
  for (const key of ['contact_id', 'deal_id', 'staff_id'] as const) {
    if (key in body) {
      if (body[key] === null || body[key] === '') out[key] = null
      else {
        const id = uuidOrNull(body[key])
        if (!id) throw new AppointmentError('Invalid link.')
        out[key] = id
      }
    }
  }
  if ('status' in body) {
    if (!(STATUSES as readonly string[]).includes(String(body.status))) throw new AppointmentError('Invalid status.')
    out.status = body.status as AppointmentStatus
  }
  if ('whatsapp_updates' in body) out.whatsapp_updates = body.whatsapp_updates === true
  return out
}

/** Linked records must belong to the account. */
export async function checkAppointmentLinks(db: SupabaseClient, accountId: string, input: AppointmentInput) {
  if (input.contact_id) {
    const { data } = await db.from('contacts').select('id').eq('id', input.contact_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new AppointmentError('Contact not found.', 404)
  }
  if (input.deal_id) {
    const { data } = await db.from('deals').select('id').eq('id', input.deal_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new AppointmentError('Deal not found.', 404)
  }
  if (input.staff_id) {
    const { data } = await db.from('profiles').select('user_id').eq('user_id', input.staff_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new AppointmentError('That person is not a member of this business.', 404)
  }
}

/** Turns the double booking constraint into a readable error. */
export function bookingConflict(error: { code?: string; message?: string } | null): AppointmentError | null {
  if (error?.code === '23P01' || /appointments_no_double_booking/.test(error?.message ?? '')) {
    return new AppointmentError('That person already has an appointment at this time.', 409)
  }
  return null
}

/** A booking page address from the business name. */
export function slugify(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '')
  return s.length >= 3 ? s : `book-${s || 'us'}`
}

const DEFAULT_HOURS = {
  mon: [['09:00', '18:00']],
  tue: [['09:00', '18:00']],
  wed: [['09:00', '18:00']],
  thu: [['09:00', '18:00']],
  fri: [['09:00', '18:00']],
  sat: [['09:00', '13:00']],
  sun: [],
}

export function normalizeSettings(row: Record<string, unknown>): BookingSettings {
  const s = row as unknown as BookingSettings
  return {
    ...s,
    timezone: isValidTimeZone(s.timezone) ? s.timezone : 'Asia/Kolkata',
    working_hours: cleanWorkingHours(row.working_hours ?? DEFAULT_HOURS),
  }
}

export async function loadBookingSettings(db: SupabaseClient, accountId: string): Promise<BookingSettings | null> {
  const { data } = await db.from('booking_settings').select(BOOKING_COLUMNS).eq('account_id', accountId).maybeSingle()
  return data ? normalizeSettings(data as Record<string, unknown>) : null
}

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

// ------------------------------------------------------------
// Staff alerts
// ------------------------------------------------------------

/** CRM alert + phone push to the staff member, or every member when none. */
export async function notifyStaff(
  db: SupabaseClient,
  appt: AppointmentRow & { account_id: string },
  type: 'appointment_soon' | 'appointment_booked',
  tz: string,
): Promise<void> {
  try {
    let userIds: string[] = []
    if (appt.staff_id) userIds = [appt.staff_id]
    else {
      const { data } = await db.from('profiles').select('user_id').eq('account_id', appt.account_id)
      userIds = ((data ?? []) as { user_id: string }[]).map((p) => p.user_id)
    }
    const who = appt.customer_name || appt.title
    const when = formatWhen(appt.starts_at, tz)
    const title = type === 'appointment_soon' ? `Starting soon: ${appt.title}` : `New booking: ${who}`
    const body = type === 'appointment_soon' ? `${when}${appt.customer_name ? ` · ${appt.customer_name}` : ''}` : when
    if (userIds.length) {
      await db.from('notifications').insert(
        userIds.map((u) => ({
          account_id: appt.account_id,
          user_id: u,
          type,
          appointment_id: appt.id,
          contact_id: appt.contact_id,
          title: title.slice(0, 250),
          body,
        })),
      )
    }
    await sendPushToAccount(db, {
      accountId: appt.account_id,
      userId: appt.staff_id,
      payload: { title, body, url: `/calendar?appointment=${appt.id}`, conversationId: '' },
    })
  } catch (err) {
    console.error('[appointments] staff alert failed:', err)
  }
}

// ------------------------------------------------------------
// WhatsApp to the customer
// ------------------------------------------------------------

/** Highest {{n}} in a template text (0 when none). */
export function variableCount(textBody: string | null | undefined): number {
  let max = 0
  for (const m of (textBody ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)) max = Math.max(max, Number(m[1]))
  return max
}

/**
 * Values for the template, by position: 1 customer name, 2 date and
 * time, 3 place or meeting link, 4 business name. Extra positions get
 * the business name.
 */
export function templateValues(
  count: number,
  v: { name: string; when: string; place: string; business: string },
): string[] {
  const order = [v.name || 'there', v.when, v.place || v.business, v.business]
  return Array.from({ length: count }, (_, i) => cleanTemplateValue(order[i] ?? v.business))
}

export type MessageKind = 'confirm' | 'day' | 'hour'

/**
 * Sends one customer message. Returns null when sent, else the reason
 * it was not (no template, no phone, paused account, send error). Never
 * throws.
 */
export async function sendAppointmentWhatsApp(
  db: SupabaseClient,
  appt: AppointmentRow & { account_id: string },
  settings: BookingSettings | null,
  kind: MessageKind,
): Promise<string | null> {
  try {
    if (!appt.whatsapp_updates) return 'WhatsApp updates are off for this appointment.'
    const name = kind === 'confirm' ? settings?.confirm_template : settings?.reminder_template
    const language = kind === 'confirm' ? settings?.confirm_language : settings?.reminder_language
    if (!settings || !name) return 'No WhatsApp template is chosen in the booking settings.'

    let phone = appt.customer_phone
    let customer = appt.customer_name
    if (appt.contact_id) {
      const { data } = await db.from('contacts').select('name, phone').eq('id', appt.contact_id).maybeSingle()
      const c = data as { name?: string | null; phone?: string | null } | null
      phone = phone || c?.phone || ''
      customer = customer || c?.name || ''
    }
    const e164 = normalizeStorePhone(phone, settings.country_code)
    if (!e164) return 'The customer has no phone number.'
    if (isBlocked(await getAccountAccessState(db, appt.account_id))) return 'The CRM account is paused.'

    let tq = db
      .from('message_templates')
      .select('body_text, header_type, header_content, language')
      .eq('account_id', appt.account_id)
      .eq('name', name)
      .eq('status', 'APPROVED')
    if (language) tq = tq.eq('language', language)
    const { data: tpl } = await tq.limit(1).maybeSingle()
    if (!tpl) return `The template "${name}" is not approved yet.`
    const template = tpl as { body_text: string; header_type?: string | null; header_content?: string | null; language?: string | null }

    const business = await businessName(db, appt.account_id)
    const place = appt.meet_link || appt.location
    const body = templateValues(variableCount(template.body_text), {
      name: customer,
      when: formatWhen(appt.starts_at, settings.timezone),
      place,
      business,
    })
    const params: { body: string[]; headerText?: string } = { body }
    if (template.header_type === 'text' && variableCount(template.header_content) > 0) {
      params.headerText = cleanTemplateValue(business)
    }

    const resolved = await resolveConversationByPhone(db, appt.account_id, e164, customer || null)
    if (!appt.contact_id) {
      await db.from('appointments').update({ contact_id: resolved.contactId }).eq('id', appt.id)
    }
    await sendMessageToConversation(db, appt.account_id, {
      conversationId: resolved.conversationId,
      messageType: 'template',
      templateName: name,
      templateLanguage: language || template.language || 'en',
      templateParams: params.body,
      templateMessageParams: params,
    })
    return null
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300)
  }
}

const SENT_COLUMN: Record<MessageKind, 'confirm_sent_at' | 'day_reminder_sent_at' | 'hour_reminder_sent_at'> = {
  confirm: 'confirm_sent_at',
  day: 'day_reminder_sent_at',
  hour: 'hour_reminder_sent_at',
}

/**
 * Claims the message (sets its *_sent_at) before sending, so two runs
 * never send it twice, then records any failure reason.
 */
export async function claimAndSend(
  db: SupabaseClient,
  appt: AppointmentRow & { account_id: string },
  settings: BookingSettings | null,
  kind: MessageKind,
  now = new Date(),
): Promise<boolean> {
  const col = SENT_COLUMN[kind]
  const { data: claimed } = await db
    .from('appointments')
    .update({ [col]: now.toISOString() })
    .eq('id', appt.id)
    .is(col, null)
    .select('id')
    .maybeSingle()
  if (!claimed) return false
  const reason = await sendAppointmentWhatsApp(db, appt, settings, kind)
  await db.from('appointments').update({ last_message_error: reason }).eq('id', appt.id)
  return reason === null
}

// ------------------------------------------------------------
// The 5 minute job
// ------------------------------------------------------------

const STAFF_LEAD_MS = 30 * 60_000

/**
 * Staff alert 30 minutes before; customer reminders 24 hours and 1 hour
 * before (each only while still in the future, and once). Returns how
 * many alerts and messages went out.
 */
export async function runAppointmentReminders(db: SupabaseClient, now = new Date()): Promise<number> {
  const horizon = new Date(now.getTime() + 24 * 3_600_000 + 10 * 60_000).toISOString()
  const { data, error } = await db
    .from('appointments')
    .select(`account_id, staff_reminded_at, ${APPOINTMENT_COLUMNS}`)
    .eq('status', 'booked')
    .gt('starts_at', now.toISOString())
    .lte('starts_at', horizon)
    .order('starts_at', { ascending: true })
    .limit(200)
  if (error) {
    console.error('[appointments] loading upcoming failed:', error.message)
    return 0
  }

  const settingsCache = new Map<string, BookingSettings | null>()
  let sent = 0
  for (const row of (data ?? []) as Array<AppointmentRow & { account_id: string; staff_reminded_at: string | null }>) {
    const left = Date.parse(row.starts_at) - now.getTime()
    if (!settingsCache.has(row.account_id)) settingsCache.set(row.account_id, await loadBookingSettings(db, row.account_id))
    const settings = settingsCache.get(row.account_id) ?? null
    const tz = settings?.timezone ?? 'Asia/Kolkata'

    if (left <= STAFF_LEAD_MS && !row.staff_reminded_at) {
      const { data: claimed } = await db
        .from('appointments')
        .update({ staff_reminded_at: now.toISOString() })
        .eq('id', row.id)
        .is('staff_reminded_at', null)
        .select('id')
        .maybeSingle()
      if (claimed) {
        await notifyStaff(db, row, 'appointment_soon', tz)
        sent++
      }
    }

    // The customer reminders need a template and the switch on.
    if (!settings?.reminder_template || !row.whatsapp_updates) continue
    // Booked less than an hour (day reminder) or 15 minutes (hour
    // reminder) before: the confirmation is enough.
    const bookedLead = Date.parse(row.starts_at) - Date.parse((row as { created_at?: string }).created_at ?? row.starts_at)
    if (settings.remind_hour_before && left <= 3_600_000 && !row.hour_reminder_sent_at && bookedLead > 75 * 60_000) {
      if (await claimAndSend(db, row, settings, 'hour', now)) sent++
    } else if (
      settings.remind_day_before &&
      left <= 24 * 3_600_000 &&
      left > 2 * 3_600_000 &&
      !row.day_reminder_sent_at &&
      bookedLead > 25 * 3_600_000
    ) {
      if (await claimAndSend(db, row, settings, 'day', now)) sent++
    }
  }
  return sent
}
