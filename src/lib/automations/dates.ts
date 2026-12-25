// ============================================================
// Dates typed into a contact's custom field (birthday, renewal), and
// whether one is due. Custom fields are plain text, so the usual ways
// of writing a date in India are accepted.
// ============================================================

export interface ContactDate {
  /** Missing when only the day and month were written. */
  year?: number
  month: number
  day: number
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function daysIn(month: number, year: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * 2026-03-12, 12-03-2026, 12/03/2026, 12.03.2026, 12-03, 12 March 1990
 * or 12 Mar. Day comes before month. Null when it is not a date.
 */
export function parseContactDate(value: string | null | undefined): ContactDate | null {
  const text = (value ?? '').trim().toLowerCase()
  let year: number | undefined
  let month: number
  let day: number
  let m: RegExpMatchArray | null
  if ((m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    year = Number(m[1])
    month = Number(m[2])
    day = Number(m[3])
  } else if ((m = text.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}))?$/))) {
    day = Number(m[1])
    month = Number(m[2])
    year = m[3] ? Number(m[3]) : undefined
  } else if ((m = text.match(/^(\d{1,2})[\s-]+([a-z]{3,9})\.?,?(?:[\s-]+(\d{4}))?$/))) {
    day = Number(m[1])
    month = MONTHS.indexOf(m[2].slice(0, 3)) + 1
    year = m[3] ? Number(m[3]) : undefined
  } else {
    return null
  }
  // Without a year, 29 February is allowed.
  if (month < 1 || month > 12 || day < 1 || day > daysIn(month, year ?? 2024)) return null
  return { year, month, day }
}

/** The day `days` after a YYYY-MM-DD day. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/**
 * Whether the written date falls on `target` (YYYY-MM-DD). `once` needs
 * the same year too; otherwise it repeats every year, and 29 February
 * is kept on the 28th in other years.
 */
export function fallsOn(date: ContactDate, target: string, once: boolean): boolean {
  const [y, m, d] = target.split('-').map(Number)
  if (once) return date.year === y && date.month === m && date.day === d
  const day = date.month === 2 && date.day === 29 && daysIn(2, y) === 28 ? 28 : date.day
  return date.month === m && day === d
}

/** "12 March", for use in a message. */
export function dayAndMonth(target: string): string {
  const [y, m, d] = target.split('-').map(Number)
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d))
}
