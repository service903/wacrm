// ============================================================
// The public pay page's data (migration 085). Server only.
// Everything the customer sees about one invoice, found by the secret
// token in the link. Only what is printed on the invoice itself, plus
// the business's UPI ID and bank details, is shown.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'

import type { InvoiceLine } from './gst'
import { HEX_COLOR_RE, imageType, loadLogo } from './issue'
import { loadReminderSettings, PAY_TOKEN_RE, upiLink, type PaidClaim } from './reminders'

export interface PayPageData {
  business: string
  gstin: string | null
  number: string
  docType: 'tax_invoice' | 'bill_of_supply' | 'invoice'
  invoiceDate: string
  dueDate: string | null
  status: 'unpaid' | 'paid' | 'cancelled'
  paidAt: string | null
  customerName: string
  lines: { name: string; quantity: number; total: number }[]
  taxable: number
  tax: number
  total: number
  bankDetails: string
  upiId: string | null
  upiLink: string | null
  claim: { utr: string; paid_on: string } | null
  /** Branding (migration 097): '#RRGGBB' or null, and the logo as a data URL. */
  brandColor: string | null
  logo: string | null
}

export interface PayInvoiceRow {
  id: string
  account_id: string
  number: string
  doc_type: 'tax_invoice' | 'bill_of_supply' | 'invoice'
  invoice_date: string
  due_date: string | null
  status: 'unpaid' | 'paid' | 'cancelled'
  paid_at: string | null
  seller: { legalName?: string; tradeName?: string | null; gstin?: string | null } | null
  customer_name: string
  contact_id: string | null
  items: InvoiceLine[] | null
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  pdf_path: string | null
  fy: string
  paid_claim: PaidClaim | null
}

const COLUMNS =
  'id, account_id, number, doc_type, invoice_date, due_date, status, paid_at, seller, customer_name, contact_id, items, taxable, cgst, sgst, igst, total, pdf_path, fy, paid_claim'

/** The invoice behind a pay link, or null (bad token, or the account is paused). */
export async function loadPayInvoice(db: SupabaseClient, token: string): Promise<PayInvoiceRow | null> {
  if (!PAY_TOKEN_RE.test(token)) return null
  const { data } = await db.from('invoices').select(COLUMNS).eq('pay_token', token).maybeSingle()
  const inv = (data as PayInvoiceRow | null) ?? null
  if (!inv) return null
  if (isBlocked(await getAccountAccessState(db, inv.account_id))) return null
  return inv
}

export async function payPageData(db: SupabaseClient, inv: PayInvoiceRow): Promise<PayPageData> {
  const settings = await loadReminderSettings(db, inv.account_id).catch(() => null)
  const { data: inv_s } = await db.from('invoice_settings').select('*').eq('account_id', inv.account_id).maybeSingle()
  const brand = (inv_s as { brand_color?: string | null } | null)?.brand_color ?? null
  const logoBytes = await loadLogo(db, inv.account_id).catch(() => null)
  const business = inv.seller?.tradeName || inv.seller?.legalName || ''
  const payee = settings?.payee_name || business || 'Payee'
  const upiId = settings?.upi_id ?? null
  const lines = (Array.isArray(inv.items) ? inv.items : []).map((l) => ({ name: l.name, quantity: l.quantity, total: l.total }))
  return {
    business,
    gstin: inv.seller?.gstin ?? null,
    number: inv.number,
    docType: inv.doc_type,
    invoiceDate: inv.invoice_date,
    dueDate: inv.due_date,
    status: inv.status,
    paidAt: inv.paid_at,
    customerName: inv.customer_name,
    lines,
    taxable: inv.taxable,
    tax: inv.cgst + inv.sgst + inv.igst,
    total: inv.total,
    bankDetails: ((inv_s as { bank_details?: string } | null)?.bank_details ?? '').trim(),
    upiId,
    upiLink: upiId && inv.status === 'unpaid' ? upiLink(upiId, payee, inv.total, `Invoice ${inv.number}`) : null,
    claim: inv.paid_claim ? { utr: inv.paid_claim.utr, paid_on: inv.paid_claim.paid_on } : null,
    brandColor: brand && HEX_COLOR_RE.test(brand) ? brand : null,
    logo: logoBytes ? `data:${imageType(logoBytes)};base64,${Buffer.from(logoBytes).toString('base64')}` : null,
  }
}
