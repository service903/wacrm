// ============================================================
// Office hours for AI auto reply: when the account chooses "auto reply
// only outside office hours", the bot stays silent while staff are in.
// ============================================================

export interface OfficeHours {
  /** ISO weekdays, 1 = Monday ... 7 = Sunday. */
  days: number[]
  /** "HH:MM" (a Postgres TIME may add ":SS"; it is ignored). */
  start: string
  end: string
  /** IANA time zone, e.g. "Asia/Kolkata". */
  timezone: string
}

export const DEFAULT_OFFICE_HOURS: OfficeHours = {
  days: [1, 2, 3, 4, 5, 6],
  start: '10:00',
  end: '17:30',
  timezone: 'Asia/Kolkata',
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/

/** Minutes since midnight for "HH:MM[:SS]", or null when malformed. */
export function timeToMinutes(value: string): number | null {
  const m = TIME_RE.exec(value.trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/** "HH:MM" from a stored TIME ("10:00:00" > "10:00"). */
export function shortTime(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback
  return timeToMinutes(value) === null ? fallback : value.trim().slice(0, 5)
}

/** Keep only valid ISO weekdays, unique and sorted. */
export function cleanOfficeDays(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const days = value.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
  return [...new Set(days)].sort((a, b) => a - b)
}

const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

/**
 * True when `now` falls on an office day between start (inclusive) and
 * end (exclusive), in the office's time zone. Anything malformed (bad
 * times, end not after start, unknown zone) returns false, so a broken
 * setting never silences the bot for good.
 */
export function isWithinOfficeHours(now: Date, hours: OfficeHours): boolean {
  const start = timeToMinutes(hours.start)
  const end = timeToMinutes(hours.end)
  if (start === null || end === null || end <= start) return false
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: hours.timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now)
  } catch {
    return false
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  const day = WEEKDAY[get('weekday')]
  if (!day || !hours.days.includes(day)) return false
  const minutes = Number(get('hour')) * 60 + Number(get('minute'))
  return minutes >= start && minutes < end
}
