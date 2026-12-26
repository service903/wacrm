// Expenses (migration 131): checking what was typed, who may do what,
// and the monthly figures. Pure, so it is easy to test and safe in the browser.

import { toCsv } from '@/lib/export/csv'

export const EXPENSE_CATEGORIES = [
  'Government fees',
  'Travel',
  'Office supplies',
  'Rent',
  'Utilities',
  'Phone and internet',
  'Salaries and wages',
  'Professional fees',
  'Marketing',
  'Food and refreshments',
  'Repairs',
  'Other',
] as const

export const EXPENSE_METHODS = ['upi', 'cash', 'bank', 'card', 'other'] as const
export type ExpenseMethod = (typeof EXPENSE_METHODS)[number]
export type ClaimStatus = 'submitted' | 'approved' | 'rejected' | 'repaid'
export type ClaimAction = 'approve' | 'reject' | 'repaid'

export interface Expense {
  id: string
  created_by: string | null
  expense_date: string
  description: string
  category: string
  amount: number
  gst_amount: number
  vendor: string
  paid_by: 'business' | 'staff'
  method: ExpenseMethod
  notes: string
  contact_id: string | null
  project_id: string | null
  billable: boolean
  invoice_id: string | null
  claim_status: ClaimStatus | null
  receipt_path: string | null
  receipt_name: string | null
}

export type ExpenseInput = Pick<
  Expense,
  'expense_date' | 'description' | 'category' | 'amount' | 'gst_amount' | 'vendor' | 'paid_by' | 'method' | 'notes' | 'contact_id' | 'project_id' | 'billable' | 'receipt_path' | 'receipt_name'
>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_PAISE = 100_000_000_000

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const id = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null)

/** This account's own receipt uploads only. */
export function receiptPrefix(accountId: string): string {
  return `account-${accountId}/expenses/`
}

export function parseExpense(body: Record<string, unknown>, accountId: string): { expense: ExpenseInput } | { error: string } {
  const date = str(body.expense_date, 10)
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) return { error: 'Choose the date.' }
  const description = str(body.description, 200)
  if (!description) return { error: 'Say what the money was for.' }
  const amount = Number(body.amount)
  if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_PAISE) return { error: 'Enter the amount.' }
  const gst = Number(body.gst_amount ?? 0)
  if (!Number.isInteger(gst) || gst < 0 || gst >= amount) return { error: 'GST must be less than the amount.' }
  const method = str(body.method, 10) as ExpenseMethod
  const contact = id(body.contact_id)
  const billable = body.billable === true
  if (billable && !contact) return { error: 'Choose the customer to bill.' }
  const path = str(body.receipt_path, 300)
  if (path && (!path.startsWith(receiptPrefix(accountId)) || path.includes('..'))) return { error: 'Attach the receipt again.' }
  return {
    expense: {
      expense_date: date,
      description,
      category: str(body.category, 40) || 'Other',
      amount,
      gst_amount: gst,
      vendor: str(body.vendor, 120),
      paid_by: body.paid_by === 'staff' ? 'staff' : 'business',
      method: EXPENSE_METHODS.includes(method) ? method : 'other',
      notes: str(body.notes, 600),
      contact_id: contact,
      project_id: id(body.project_id),
      billable,
      receipt_path: path || null,
      receipt_name: path ? str(body.receipt_name, 120) || 'Receipt' : null,
    },
  }
}

/** The status a claim moves to, or null when that step is not allowed. */
export function nextClaimStatus(current: ClaimStatus | null, action: ClaimAction): ClaimStatus | null {
  if (action === 'approve') return current === 'submitted' || current === 'rejected' ? 'approved' : null
  if (action === 'reject') return current === 'submitted' || current === 'approved' ? 'rejected' : null
  return current === 'approved' ? 'repaid' : null
}

/** A team member changes their own entry only until it is decided. */
export function mayChange(e: Pick<Expense, 'created_by' | 'claim_status'>, userId: string, isAdmin: boolean): boolean {
  if (isAdmin) return true
  return e.created_by === userId && e.claim_status !== 'approved' && e.claim_status !== 'repaid'
}

export interface MonthFigures {
  /** YYYY-MM */
  month: string
  moneyIn: number
  moneyOut: number
}

/** The last `count` months up to and including `month`, oldest first. */
export function monthsUpTo(month: string, count: number): string[] {
  const [y, m] = month.split('-').map(Number)
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - count + i, 1)).toISOString().slice(0, 7))
}

/** First day of the month and of the month after it. */
export function monthRange(month: string): { from: string; before: string } {
  const [y, m] = month.split('-').map(Number)
  return { from: `${month}-01`, before: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10) }
}

/** Rejected claims are not money the business spends. */
export const counts = (e: Pick<Expense, 'claim_status'>) => e.claim_status !== 'rejected'

export function byCategory(rows: Pick<Expense, 'category' | 'amount' | 'claim_status'>[]): { category: string; amount: number }[] {
  const sums = new Map<string, number>()
  for (const r of rows.filter(counts)) sums.set(r.category, (sums.get(r.category) ?? 0) + r.amount)
  return [...sums].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount)
}

export function monthlyFigures(
  months: string[],
  paidInvoices: { total: number; paid_at: string | null }[],
  expenses: Pick<Expense, 'amount' | 'expense_date' | 'claim_status'>[],
): MonthFigures[] {
  // Payments are stamped in UTC; the month that counts is India's.
  const indianMonth = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(0, 7)
  return months.map((month) => ({
    month,
    moneyIn: paidInvoices.filter((i) => i.paid_at && indianMonth(i.paid_at) === month).reduce((s, i) => s + i.total, 0),
    moneyOut: expenses.filter((e) => counts(e) && e.expense_date.startsWith(month)).reduce((s, e) => s + e.amount, 0),
  }))
}

const rupees = (paise: number) => (paise / 100).toFixed(2)

/** Opens in Excel. */
export function expensesCsv(rows: (Expense & { customer?: string; project?: string; person?: string })[]): string {
  return toCsv(
    ['Date', 'Description', 'Category', 'Amount', 'GST included', 'Vendor', 'Paid by', 'Method', 'Entered by', 'Customer', 'Project', 'Claim', 'Billed', 'Notes'],
    rows.map((e) => [
      e.expense_date,
      e.description,
      e.category,
      rupees(e.amount),
      rupees(e.gst_amount),
      e.vendor,
      e.paid_by === 'staff' ? 'Team member' : 'Business',
      e.method,
      e.person ?? '',
      e.customer ?? '',
      e.project ?? '',
      e.claim_status ?? '',
      e.invoice_id ? 'Yes' : e.billable ? 'Not yet' : '',
      e.notes,
    ]),
  )
}
