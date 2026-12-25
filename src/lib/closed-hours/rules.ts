// ============================================================
// Closed hours reply: when is the office closed, and which closed
// period is this? Pure, no I/O.
// ============================================================

import { cleanOfficeDays, timeToMinutes } from '@/lib/ai/office-hours'

export const MAX_HOLIDAYS = 100
export const MAX_MESSAGE = 1000

export interface Holiday {
  /** "YYYY-MM-DD" */
  date: string
  name: string
}

export interface ClosedHoursSettings {
  enabled: boolean
  /** ISO weekdays the office opens, 1 = Monday. */
  days: number[]
  start_time: string
  end_time: string
  time_zone: string
  message: string
  reply_to_calls: boolean
  holidays: Holiday[]
}

export const DEFAULT_SETTINGS: ClosedHoursSettings = {
  enabled: false,
  days: [1, 2, 3, 4, 5, 6],
  start_time: '10:00',
  end_time: '17:30',
  time_zone: 'Asia/Kolkata',
  message: '',
  reply_to_calls: true,
  holidays: [],
}

export function defaultMessage(business: string): string {
  return `Thank you for contacting ${business || 'us'}. Our office is closed now. We are open Monday to Saturday, 10.00 AM to 5.30 PM, and closed on public holidays. Please leave your message here and we will reply on the next working day.`
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const isDate = (v: string) => DATE_RE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v

export function cleanHolidays(value: unknown): Holiday[] {
  if (!Array.isArray(value)) return []
  const byDate = new Map<string, Holiday>()
  for (const raw of value) {
    const h = (raw ?? {}) as { date?: unknown; name?: unknown }
    const date = typeof h.date === 'string' ? h.date : ''
    if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date)) || !isDate(date)) continue
    byDate.set(date, { date, name: typeof h.name === 'string' ? h.name.trim().slice(0, 80) : '' })
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_HOLIDAYS)
}

/** What the Settings form sent, or the reason it can't be saved. */
export function parseSettings(body: Record<string, unknown>): { settings: ClosedHoursSettings } | { error: string } {
  const start = typeof body.start_time === 'string' ? body.start_time : ''
  const end = typeof body.end_time === 'string' ? body.end_time : ''
  const from = timeToMinutes(start)
  const to = timeToMinutes(end)
  if (from === null || to === null || to <= from) return { error: 'Closing time must be after opening time.' }
  const days = cleanOfficeDays(body.days)
  if (days.length === 0) return { error: 'Choose at least one working day.' }
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (!message) return { error: 'Write the message customers will get.' }
  if (message.length > MAX_MESSAGE) return { error: `Keep the message within ${MAX_MESSAGE} characters.` }
  const zone = typeof body.time_zone === 'string' && body.time_zone ? body.time_zone : DEFAULT_SETTINGS.time_zone
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
  } catch {
    return { error: 'Unknown time zone.' }
  }
  return {
    settings: {
      enabled: body.enabled === true,
      days,
      start_time: start.slice(0, 5),
      end_time: end.slice(0, 5),
      time_zone: zone,
      message,
      reply_to_calls: body.reply_to_calls !== false,
      holidays: cleanHolidays(body.holidays),
    },
  }
}

/**
 * Null while the office is open. While closed, the date it next opens:
 * Saturday evening, Sunday and Monday before opening all give Monday, so
 * they count as one closed period.
 */
export function closedPeriod(now: Date, s: ClosedHoursSettings): string | null {
  const start = timeToMinutes(s.start_time)
  const end = timeToMinutes(s.end_time)
  if (start === null || end === null || end <= start) return null
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: s.time_zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
  } catch {
    return null
  }
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const today = Date.UTC(get('year'), get('month') - 1, get('day'))
  const minutes = get('hour') * 60 + get('minute')
  const holidays = new Set(s.holidays.map((h) => h.date))

  for (let ahead = 0; ahead <= 370; ahead++) {
    const day = new Date(today + ahead * 86_400_000)
    const date = day.toISOString().slice(0, 10)
    const weekday = day.getUTCDay() || 7
    if (!s.days.includes(weekday) || holidays.has(date)) continue
    if (ahead > 0 || minutes < start) return date
    if (minutes < end) return null
  }
  // No working day in a year: still closed.
  return new Date(today).toISOString().slice(0, 10)
}
