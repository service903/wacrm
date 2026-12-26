// ============================================================
// Compliance reminders (migration 095): the tax calendar. Pure, safe
// in the browser.
//
//   PRESETS             the usual Indian due dates, ready to add
//   nextDueDate         the next due date on or after a day
//   sendWindowOpen      true from "days before" up to the due date
//   fillTitle           {month}, {quarter}, {fy}, {last_fy} filled in
//   parseReminderInput  checks what the settings screen sends
//
// Dates are India dates as 'YYYY-MM-DD' strings throughout.
// ============================================================

export type Frequency = 'monthly' | 'dates'

export interface ReminderSchedule {
  frequency: Frequency
  day_of_month: number | null
  /** 'MM-DD' */
  dates: string[]
  days_before: number
}

export interface PresetDef {
  key: string
  title: string
  frequency: Frequency
  day_of_month?: number
  dates?: string[]
  days_before: number
}

/**
 * The usual due dates. The government sometimes extends a date: the
 * business edits the reminder when it does.
 */
export const PRESETS: PresetDef[] = [
  { key: 'tds_payment', title: 'TDS payment for {month}', frequency: 'monthly', day_of_month: 7, days_before: 3 },
  { key: 'gstr1_data', title: 'Sales invoice details for GSTR-1 for {month}', frequency: 'monthly', day_of_month: 11, days_before: 5 },
  { key: 'gstr3b', title: 'GSTR-3B filing and GST payment for {month}', frequency: 'monthly', day_of_month: 20, days_before: 4 },
  { key: 'pf_esi', title: 'PF and ESI payment for {month}', frequency: 'monthly', day_of_month: 15, days_before: 3 },
  { key: 'advance_tax', title: 'Advance tax instalment for {fy}', frequency: 'dates', dates: ['06-15', '09-15', '12-15', '03-15'], days_before: 7 },
  { key: 'tds_return', title: 'Quarterly TDS return for {quarter}', frequency: 'dates', dates: ['07-31', '10-31', '01-31', '05-31'], days_before: 7 },
  { key: 'itr', title: 'Income tax return for {last_fy}', frequency: 'dates', dates: ['07-31'], days_before: 15 },
  { key: 'gstr9', title: 'GST annual return (GSTR-9) for {last_fy}', frequency: 'dates', dates: ['12-31'], days_before: 15 },
]

export const TITLE_MAX = 120
export const MAX_DATES = 12
export const MAX_DAYS_BEFORE = 30
export const MAX_TAGS = 20

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MMDD_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const parts = (date: string) => date.split('-').map(Number) as [number, number, number]

export function addDays(date: string, days: number): string {
  const [y, m, d] = parts(date)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

/** The day in that month, kept inside it (31 in June is the 30th). */
function dayIn(y: number, m: number, day: number): string {
  return ymd(y, m, Math.min(day, daysIn(y, m)))
}

/** The first due date on or after `from`, or null when there is none. */
export function nextDueDate(s: Pick<ReminderSchedule, 'frequency' | 'day_of_month' | 'dates'>, from: string): string | null {
  const [y, m] = parts(from)
  if (s.frequency === 'monthly') {
    if (!s.day_of_month) return null
    const here = dayIn(y, m, s.day_of_month)
    if (here >= from) return here
    return m === 12 ? dayIn(y + 1, 1, s.day_of_month) : dayIn(y, m + 1, s.day_of_month)
  }
  let best: string | null = null
  for (const md of s.dates) {
    if (!MMDD_RE.test(md)) continue
    const [mm, dd] = md.split('-').map(Number)
    let d = dayIn(y, mm, dd)
    if (d < from) d = dayIn(y + 1, mm, dd)
    if (!best || d < best) best = d
  }
  return best
}

/** The due date whose sending window includes `today`, or null. */
export function dueDateInWindow(s: ReminderSchedule, today: string): string | null {
  const due = nextDueDate(s, today)
  if (!due) return null
  return addDays(due, -s.days_before) <= today ? due : null
}

export function sendWindowOpen(s: ReminderSchedule, today: string): boolean {
  return dueDateInWindow(s, today) !== null
}

/** "2026-27" for the financial year a date falls in. */
export function financialYear(date: string): string {
  const [y, m] = parts(date)
  const start = m >= 4 ? y : y - 1
  return `${start}-${pad((start + 1) % 100)}`
}

/** The last full quarter before the due date's quarter. */
export function previousQuarter(date: string): string {
  const [y, m] = parts(date)
  // Quarters of the financial year: Q1 Apr-Jun ... Q4 Jan-Mar.
  const q = m >= 4 ? Math.floor((m - 4) / 3) + 1 : 4
  const fyStart = m >= 4 ? y : y - 1
  const pq = q === 1 ? 4 : q - 1
  const pStart = q === 1 ? fyStart - 1 : fyStart
  const firstMonth = pq === 4 ? 1 : 4 + (pq - 1) * 3
  const yearOf = pq === 4 ? pStart + 1 : pStart
  return `Q${pq} (${SHORT[firstMonth - 1]} to ${SHORT[firstMonth + 1]} ${yearOf})`
}

/** The title with its {month}, {quarter}, {fy} and {last_fy} filled in for a due date. */
export function fillTitle(title: string, due: string): string {
  const [y, m] = parts(due)
  const pm = m === 1 ? 12 : m - 1
  const py = m === 1 ? y - 1 : y
  const fy = financialYear(due)
  const lastFy = financialYear(`${Number(fy.slice(0, 4)) - 1}-06-01`)
  return title
    .replace(/\{month\}/gi, `${MONTHS[pm - 1]} ${py}`)
    .replace(/\{quarter\}/gi, previousQuarter(due))
    .replace(/\{last_fy\}/gi, `FY ${lastFy}`)
    .replace(/\{fy\}/gi, `FY ${fy}`)
}

/** "15 Dec 2026" */
export function formatDue(date: string): string {
  const [y, m, d] = parts(date)
  return `${d} ${SHORT[m - 1]} ${y}`
}

/** "15 Jun" for an 'MM-DD'. */
export function formatMonthDay(md: string): string {
  const [m, d] = md.split('-').map(Number)
  return `${d} ${SHORT[m - 1]}`
}

/** Reads "15/06, 15/09" or "15 Jun, 15 Sep" into 'MM-DD' strings. */
export function parseDatesText(text: string): string[] | null {
  const out: string[] = []
  for (const raw of text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    let d: number
    let m: number
    const num = raw.match(/^(\d{1,2})\s*[/.-]\s*(\d{1,2})$/)
    const word = raw.match(/^(\d{1,2})\s*([A-Za-z]{3,9})$/)
    if (num) {
      d = Number(num[1])
      m = Number(num[2])
    } else if (word) {
      d = Number(word[1])
      m = SHORT.findIndex((s) => s.toLowerCase() === word[2].slice(0, 3).toLowerCase()) + 1
    } else return null
    if (m < 1 || m > 12 || d < 1 || d > daysIn(2024, m)) return null
    const md = `${pad(m)}-${pad(d)}`
    if (!out.includes(md)) out.push(md)
  }
  return out.length ? out : null
}

export interface ReminderInput {
  preset: string | null
  title: string
  frequency: Frequency
  day_of_month: number | null
  dates: string[]
  days_before: number
  tag_ids: string[]
  template_name: string | null
  template_language: string | null
  enabled: boolean
}

/** Checks what the settings screen sends. */
export function parseReminderInput(body: Record<string, unknown>): { value: ReminderInput } | { error: string } {
  const title = typeof body.title === 'string' ? body.title.trim().replace(/\s+/g, ' ') : ''
  if (!title || title.length > TITLE_MAX) return { error: `Enter what is due (up to ${TITLE_MAX} characters).` }
  const frequency = body.frequency === 'dates' ? 'dates' : body.frequency === 'monthly' ? 'monthly' : null
  if (!frequency) return { error: 'Choose every month or fixed dates.' }
  let day: number | null = null
  let dates: string[] = []
  if (frequency === 'monthly') {
    day = Number(body.day_of_month)
    if (!Number.isInteger(day) || day < 1 || day > 31) return { error: 'Enter the day of the month (1 to 31).' }
  } else {
    dates = Array.isArray(body.dates) ? body.dates.filter((d): d is string => typeof d === 'string' && MMDD_RE.test(d)) : []
    dates = [...new Set(dates)]
    if (!dates.length || dates.length > MAX_DATES) return { error: `Enter 1 to ${MAX_DATES} dates, like 15/06, 15/09.` }
  }
  const before = Number(body.days_before)
  if (!Number.isInteger(before) || before < 0 || before > MAX_DAYS_BEFORE) {
    return { error: `Days before must be 0 to ${MAX_DAYS_BEFORE}.` }
  }
  const tags = Array.isArray(body.tag_ids) ? [...new Set(body.tag_ids.filter((t): t is string => typeof t === 'string' && UUID_RE.test(t)))] : []
  if (tags.length > MAX_TAGS) return { error: `Choose up to ${MAX_TAGS} tags.` }
  const templateName = typeof body.template_name === 'string' && body.template_name.trim() ? body.template_name.trim().slice(0, 512) : null
  const templateLanguage =
    templateName && typeof body.template_language === 'string' && body.template_language.trim() ? body.template_language.trim().slice(0, 20) : null
  const enabled = body.enabled === true
  if (enabled && !tags.length) return { error: 'Choose at least one client tag before turning it on.' }
  if (enabled && !templateName) return { error: 'Choose a WhatsApp template before turning it on.' }
  const preset = typeof body.preset === 'string' && PRESETS.some((p) => p.key === body.preset) ? body.preset : null
  return {
    value: {
      preset,
      title,
      frequency,
      day_of_month: day,
      dates,
      days_before: before,
      tag_ids: tags,
      template_name: templateName,
      template_language: templateLanguage,
      enabled,
    },
  }
}

// ------------------------------------------------------------
// The suggested WhatsApp template. Variables, in order: 1 client name,
// 2 what is due, 3 due date, 4 business name. The body must not end
// with a variable: Meta refuses that.
// ------------------------------------------------------------

export const COMPLIANCE_TEMPLATE_NAME = 'compliance_reminder'

export const COMPLIANCE_TEMPLATE_BODY =
  'Dear {{1}},\n\nThis is a reminder from {{4}}: {{2}} is due on {{3}}.\n\nPlease share the required details or complete the payment before the due date, so that everything is filed on time.\n\nReply to this message if you have any questions.'

export const COMPLIANCE_TEMPLATE_SAMPLES = ['Anu', 'TDS payment for November 2026', '7 Dec 2026', 'Legalright']

/** The template as sent to /api/whatsapp/templates/submit. */
export function complianceTemplatePayload() {
  return {
    name: COMPLIANCE_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: COMPLIANCE_TEMPLATE_BODY,
    sample_values: { body: COMPLIANCE_TEMPLATE_SAMPLES },
  }
}

/** Template values in the order above; extra positions get the business name. */
export function complianceValues(count: number, v: { name: string; what: string; due: string; business: string }): string[] {
  const order = [v.name || 'there', v.what, v.due, v.business]
  return Array.from({ length: count }, (_, i) => order[i] ?? v.business)
}
