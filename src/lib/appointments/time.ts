// ============================================================
// Time helpers for appointments: business time zone <-> UTC, and the
// free slots shown on the public booking page. Pure, no I/O.
// ============================================================

export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
export type Weekday = (typeof WEEKDAYS)[number]
export type WorkingHours = Partial<Record<Weekday, [string, string][]>>

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Wall clock parts of an instant in a time zone. */
export function zonedParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  }).formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    weekday: get('weekday').slice(0, 3).toLowerCase() as Weekday,
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  }
}

/** Offset of the zone from UTC at that instant, in minutes (IST = +330). */
function offsetMinutes(date: Date, tz: string): number {
  const p = zonedParts(date, tz)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  return Math.round((asUtc - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000)
}

/** "2026-12-10" + "10:30" in the zone, as a UTC instant. */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  // Two passes settle the offset around daylight saving changes.
  let utc = guess - offsetMinutes(new Date(guess), tz) * 60_000
  utc = guess - offsetMinutes(new Date(utc), tz) * 60_000
  return new Date(utc)
}

/** The next n calendar dates (YYYY-MM-DD) in the zone, starting today. */
export function upcomingDates(now: Date, tz: string, days: number): string[] {
  const out: string[] = []
  const start = zonedParts(now, tz)
  const base = Date.UTC(start.year, start.month - 1, start.day)
  for (let i = 0; i < days; i++) {
    const d = new Date(base + i * 86_400_000)
    out.push(d.toISOString().slice(0, 10))
  }
  return out
}

function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split('-').map(Number)
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
}

/** Keeps only well formed, ordered ranges; drops anything else. */
export function cleanWorkingHours(raw: unknown): WorkingHours {
  const out: WorkingHours = {}
  if (!raw || typeof raw !== 'object') return out
  for (const day of WEEKDAYS) {
    const ranges = (raw as Record<string, unknown>)[day]
    if (!Array.isArray(ranges)) continue
    const ok: [string, string][] = []
    for (const r of ranges.slice(0, 4)) {
      if (Array.isArray(r) && r.length === 2 && TIME_RE.test(String(r[0])) && TIME_RE.test(String(r[1])) && r[0] < r[1]) {
        ok.push([String(r[0]), String(r[1])])
      }
    }
    out[day] = ok.sort((a, b) => a[0].localeCompare(b[0]))
  }
  return out
}

export interface SlotRules {
  timezone: string
  slotMinutes: number
  bufferMinutes: number
  minNoticeHours: number
  maxDaysAhead: number
  workingHours: WorkingHours
}

export interface Busy {
  start: string
  end: string
}

/**
 * Free start times per date. A slot is offered when it sits inside
 * working hours, starts after the minimum notice, and neither it nor
 * its buffer overlaps a booked appointment.
 */
export function freeSlots(
  rules: SlotRules,
  busy: Busy[],
  now: Date,
  onlyDate?: string,
): { date: string; slots: string[] }[] {
  const step = rules.slotMinutes * 60_000
  const buffer = rules.bufferMinutes * 60_000
  const earliest = now.getTime() + rules.minNoticeHours * 3_600_000
  const blocked = busy.map((b) => [Date.parse(b.start) - buffer, Date.parse(b.end) + buffer] as const)
  const dates = upcomingDates(now, rules.timezone, rules.maxDaysAhead).filter((d) => !onlyDate || d === onlyDate)

  return dates.map((date) => {
    const slots: string[] = []
    for (const [from, to] of rules.workingHours[weekdayOf(date)] ?? []) {
      const end = zonedToUtc(date, to, rules.timezone).getTime()
      for (let t = zonedToUtc(date, from, rules.timezone).getTime(); t + step <= end; t += step) {
        if (t < earliest) continue
        if (blocked.some(([bs, be]) => t < be && t + step > bs)) continue
        slots.push(new Date(t).toISOString())
      }
    }
    return { date, slots }
  })
}

/** "Wed, 10 Dec, 10:30 am" in the business's zone, for messages. */
export function formatWhen(iso: string, tz: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

export function isDateString(s: string): boolean {
  return DATE_RE.test(s)
}
