/**
 * Fee schedules (migration 105): the parts that are safe in the browser.
 * Checking a fee plan, the amounts per term, and the fee notice template.
 */

export interface FeeItem {
  name: string
  /** Paise, GST included. */
  amount: number
  gst_rate: number
  hsn: string
}

export interface FeeTermInput {
  id?: string
  label: string
  percent: number
  issue_on: string
  due_on: string
}

export interface FeePlanInput {
  name: string
  class_names: string[]
  bus_only: boolean
  items: FeeItem[]
  active: boolean
  notice_template_name: string | null
  notice_template_language: string | null
  terms: FeeTermInput[]
}

export const GST_RATES = [0, 5, 12, 18, 28]
/** Rs 10 lakh per fee head is plenty for a school. */
const MAX_AMOUNT = 10_00_000_00

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
function isDate(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

export function parseFeePlan(body: unknown): FeePlanInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  const name = text(b.name, 80)
  if (!name) return { error: 'Enter a name for the fees, for example "Annual fees 2026-27".' }
  const classes = Array.isArray(b.class_names)
    ? Array.from(new Set(b.class_names.map((c) => text(c, 40)).filter(Boolean))).slice(0, 60)
    : []
  const items: FeeItem[] = []
  for (const raw of Array.isArray(b.items) ? b.items.slice(0, 20) : []) {
    const r = (raw ?? {}) as Record<string, unknown>
    const n = text(r.name, 60)
    const amount = Math.round(Number(r.amount))
    if (!n && !amount) continue
    if (!n) return { error: 'Every fee needs a name.' }
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) return { error: `Enter a valid amount for ${n}.` }
    const gst = Number(r.gst_rate)
    items.push({ name: n, amount, gst_rate: GST_RATES.includes(gst) ? gst : 0, hsn: text(r.hsn, 8).replace(/\D/g, '') })
  }
  if (items.length === 0) return { error: 'Add at least one fee, for example "Tuition fee".' }

  const terms: FeeTermInput[] = []
  for (const raw of Array.isArray(b.terms) ? b.terms.slice(0, 12) : []) {
    const r = (raw ?? {}) as Record<string, unknown>
    const label = text(r.label, 40)
    if (!label) return { error: 'Every term needs a name, for example "Term 1".' }
    const percent = Math.round(Number(r.percent) * 100) / 100
    if (!(percent > 0 && percent <= 100)) return { error: `The share for ${label} must be between 1 and 100%.` }
    if (!isDate(r.issue_on) || !isDate(r.due_on)) return { error: `Enter the bill date and due date for ${label}.` }
    if (r.due_on < r.issue_on) return { error: `The due date for ${label} is before its bill date.` }
    terms.push({ ...(typeof r.id === 'string' && /^[0-9a-f-]{36}$/i.test(r.id) ? { id: r.id } : {}), label, percent, issue_on: r.issue_on, due_on: r.due_on })
  }
  if (terms.length === 0) return { error: 'Add at least one term.' }
  const sum = Math.round(terms.reduce((s, t) => s + t.percent, 0) * 100) / 100
  if (sum !== 100) return { error: `The terms add up to ${sum}%. They must add up to 100%.` }
  const [tname, tlang] = typeof b.notice_template === 'string' ? b.notice_template.split('|') : []
  return {
    name,
    class_names: classes,
    bus_only: b.bus_only === true,
    items,
    active: b.active !== false,
    notice_template_name: tname || null,
    notice_template_language: tlang || null,
    terms,
  }
}

/**
 * The invoice lines for one term: each fee times the term's share, in
 * whole rupees. The last term takes whatever rounding left over, so the
 * year adds up exactly.
 */
export function termLines(items: FeeItem[], percent: number, isLast: boolean, earlierPercents: number[] = []): { name: string; amount: number; gst_rate: number; hsn: string }[] {
  return items.map((it) => {
    const share = (p: number) => Math.round((it.amount * p) / 100 / 100) * 100
    const amount = isLast ? it.amount - earlierPercents.reduce((s, p) => s + share(p), 0) : share(percent)
    return { name: it.name, amount, gst_rate: it.gst_rate, hsn: it.hsn }
  }).filter((l) => l.amount > 0)
}

export function planTotal(items: FeeItem[]): number {
  return items.reduce((s, i) => s + i.amount, 0)
}

export const FEE_TEMPLATE_NAME = 'fee_notice'

/**
 * Variables, in order: 1 parent's first name, 2 what for ("Term 1 fees"),
 * 3 student name, 4 amount, 5 due date, 6 school name. The button opens
 * the invoice's pay page (/pay/<token>).
 */
export const FEE_TEMPLATE_BODY =
  'Dear {{1}},\n\nThe {{2}} for {{3}} is ₹{{4}}, due by {{5}}.\n\nSent by {{6}}.\n\nTap the button below to see the bill and pay by UPI. Please ignore this if you have already paid.'

export const FEE_TEMPLATE_SAMPLES = ['Priya', 'Term 1 fees', 'Diya Menon', '19,200.00', '15 June 2026', 'Brightwood Public School']

export function feeTemplatePayload(payBase: string, buttonText: string) {
  return {
    name: FEE_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: FEE_TEMPLATE_BODY,
    sample_values: { body: FEE_TEMPLATE_SAMPLES },
    buttons: [{ type: 'URL' as const, text: buttonText, url: `${payBase}{{1}}`, example: `${payBase}x7Kq2mVb9TzR4LwPa1NcYe` }],
  }
}
