/**
 * Tally export - GST invoices and their payments as Tally XML files
 * the business imports in TallyPrime (Gateway of Tally > Import >
 * Masters, then Import > Transactions).
 *
 *   tallyMastersXml  - the customers as ledgers under Sundry Debtors
 *                      (name, address, state, GSTIN), plus, if asked,
 *                      the Sales, GST and bank ledgers the vouchers use.
 *   tallyVouchersXml - a Sales voucher per invoice (customer debited,
 *                      sales and CGST/SGST/IGST credited, bill-wise
 *                      against the invoice number) and a Receipt voucher
 *                      per paid invoice (bank debited, customer
 *                      credited against the same bill).
 *
 * Amounts in the CRM are paise; Tally wants rupees with 2 decimals. In
 * Tally XML a debit is a negative amount with ISDEEMEDPOSITIVE Yes, a
 * credit a positive amount with ISDEEMEDPOSITIVE No. Cancelled invoices
 * are left out.
 */

import { EXPORT_POS, stateName } from '@/lib/invoices/gst'

export interface TallyLedgerNames {
  sales: string
  cgst: string
  sgst: string
  igst: string
  /** Where customer payments go: a bank, UPI or cash ledger. */
  receipt: string
  /** Group for customer ledgers. */
  customerGroup: string
}

export const DEFAULT_TALLY_LEDGERS: TallyLedgerNames = {
  sales: 'Sales',
  cgst: 'Output CGST',
  sgst: 'Output SGST',
  igst: 'Output IGST',
  receipt: 'Bank',
  customerGroup: 'Sundry Debtors',
}

/** Ledger names from user input: trimmed, no control characters, at most 100 long. */
export function sanitizeLedgerNames(input: Partial<Record<keyof TallyLedgerNames, unknown>>): TallyLedgerNames {
  const out = { ...DEFAULT_TALLY_LEDGERS }
  for (const key of Object.keys(DEFAULT_TALLY_LEDGERS) as (keyof TallyLedgerNames)[]) {
    const raw = input[key]
    if (typeof raw !== 'string') continue
    const clean = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
    if (clean) out[key] = clean
  }
  return out
}

export interface TallyInvoice {
  number: string
  invoice_date: string
  doc_type: 'tax_invoice' | 'bill_of_supply' | 'invoice'
  status: 'unpaid' | 'paid' | 'cancelled'
  customer_name: string
  customer_phone: string | null
  customer_gstin: string | null
  customer_address: string
  place_of_supply: string
  customer_country?: string | null
  items: unknown
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  payment_method: string | null
  transaction_id: string | null
  paid_at: string | null
}

export function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}

/** 3298900 paise -> "32989.00" */
export function tallyAmount(paise: number): string {
  return (paise / 100).toFixed(2)
}

/** "2026-12-01" -> "20261201" */
export function tallyDate(isoDate: string): string {
  return isoDate.slice(0, 10).replace(/-/g, '')
}

/** The date in India of a timestamp, as YYYY-MM-DD. */
export function indiaDay(timestamp: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(timestamp))
}

/**
 * The customer's ledger name. Tally needs unique ledger names, and
 * two walk-in customers can share a name, so the phone number's last
 * ten digits go in brackets.
 */
export function partyLedgerName(inv: Pick<TallyInvoice, 'customer_name' | 'customer_phone'>): string {
  const name = inv.customer_name.replace(/\s+/g, ' ').trim()
  const digits = (inv.customer_phone ?? '').replace(/\D/g, '').slice(-10)
  if (name && digits) return `${name} (${digits})`.slice(0, 100)
  if (name) return name.slice(0, 100)
  if (digits) return `Customer ${digits}`
  return 'Cash customer'
}

function envelope(reportName: 'All Masters' | 'Vouchers', messages: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    ' <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>',
    ' <BODY>',
    '  <IMPORTDATA>',
    `   <REQUESTDESC><REPORTNAME>${reportName}</REPORTNAME></REQUESTDESC>`,
    '   <REQUESTDATA>',
    ...messages.map((m) => `    <TALLYMESSAGE xmlns:UDF="TallyUDF">${m}</TALLYMESSAGE>`),
    '   </REQUESTDATA>',
    '  </IMPORTDATA>',
    ' </BODY>',
    '</ENVELOPE>',
    '',
  ].join('\n')
}

function ledgerMaster(name: string, inner: string): string {
  const n = xmlEscape(name)
  return `<LEDGER NAME="${n}" ACTION="Create"><NAME.LIST><NAME>${n}</NAME></NAME.LIST>${inner}</LEDGER>`
}

const live = (invoices: readonly TallyInvoice[]) => invoices.filter((i) => i.status !== 'cancelled')

export function tallyMastersXml(
  invoices: readonly TallyInvoice[],
  ledgers: TallyLedgerNames,
  opts: { includeAccountLedgers: boolean } = { includeAccountLedgers: true },
): string {
  const messages: string[] = []
  if (opts.includeAccountLedgers) {
    messages.push(ledgerMaster(ledgers.sales, '<PARENT>Sales Accounts</PARENT><AFFECTSSTOCK>No</AFFECTSSTOCK>'))
    const tax = (name: string, head: string) =>
      ledgerMaster(
        name,
        `<PARENT>Duties &amp; Taxes</PARENT><TAXTYPE>GST</TAXTYPE><GSTDUTYHEAD>${head}</GSTDUTYHEAD>`,
      )
    messages.push(tax(ledgers.cgst, 'Central Tax'), tax(ledgers.sgst, 'State Tax'), tax(ledgers.igst, 'Integrated Tax'))
    messages.push(ledgerMaster(ledgers.receipt, '<PARENT>Bank Accounts</PARENT>'))
  }

  const seen = new Set<string>()
  for (const inv of live(invoices)) {
    const name = partyLedgerName(inv)
    if (seen.has(name)) continue
    seen.add(name)
    // Exports (place of supply 96): the customer's country, no Indian state.
    const abroad = inv.place_of_supply === EXPORT_POS
    const country = abroad ? inv.customer_country?.trim() || 'Outside India' : 'India'
    const parts = [
      `<PARENT>${xmlEscape(ledgers.customerGroup)}</PARENT>`,
      '<ISBILLWISEON>Yes</ISBILLWISEON>',
      `<COUNTRYNAME>${xmlEscape(country)}</COUNTRYNAME>`,
    ]
    const address = inv.customer_address.replace(/\s+/g, ' ').trim()
    if (address) parts.push(`<ADDRESS.LIST TYPE="String"><ADDRESS>${xmlEscape(address.slice(0, 200))}</ADDRESS></ADDRESS.LIST>`)
    const state = abroad ? '' : stateName(inv.place_of_supply)
    if (state) parts.push(`<LEDSTATENAME>${xmlEscape(state)}</LEDSTATENAME>`)
    if (inv.customer_gstin) {
      parts.push('<GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>')
      parts.push(`<PARTYGSTIN>${xmlEscape(inv.customer_gstin)}</PARTYGSTIN>`)
    }
    if (inv.customer_phone) parts.push(`<LEDGERMOBILE>${xmlEscape(inv.customer_phone)}</LEDGERMOBILE>`)
    messages.push(ledgerMaster(name, parts.join('')))
  }
  return envelope('All Masters', messages)
}

function entry(ledger: string, paise: number, debit: boolean, extra = ''): string {
  const amount = debit ? `-${tallyAmount(paise)}` : tallyAmount(paise)
  return (
    `<ALLLEDGERENTRIES.LIST><LEDGERNAME>${xmlEscape(ledger)}</LEDGERNAME>` +
    `<ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>${extra}<AMOUNT>${amount}</AMOUNT></ALLLEDGERENTRIES.LIST>`
  )
}

function bill(number: string, paise: number, debit: boolean, type: 'New Ref' | 'Agst Ref'): string {
  const amount = debit ? `-${tallyAmount(paise)}` : tallyAmount(paise)
  return `<BILLALLOCATIONS.LIST><NAME>${xmlEscape(number)}</NAME><BILLTYPE>${type}</BILLTYPE><AMOUNT>${amount}</AMOUNT></BILLALLOCATIONS.LIST>`
}

function itemSummary(items: unknown): string {
  if (!Array.isArray(items)) return ''
  return items
    .map((it) => {
      const row = it as { name?: unknown; quantity?: unknown }
      const name = typeof row.name === 'string' ? row.name : ''
      const qty = typeof row.quantity === 'number' && row.quantity !== 1 ? ` x ${row.quantity}` : ''
      return name ? `${name}${qty}` : ''
    })
    .filter(Boolean)
    .join(', ')
}

export interface TallyVoucherRange {
  /** YYYY-MM-DD, both inclusive. */
  from: string
  to: string
}

export function tallyVouchersXml(
  invoices: readonly TallyInvoice[],
  ledgers: TallyLedgerNames,
  range: TallyVoucherRange,
): { xml: string; sales: number; receipts: number } {
  const inRange = (day: string) => day >= range.from && day <= range.to
  const messages: string[] = []
  let sales = 0
  let receipts = 0

  const sorted = [...live(invoices)].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.number.localeCompare(b.number))
  for (const inv of sorted) {
    const party = partyLedgerName(inv)
    if (inRange(inv.invoice_date)) {
      const narration = [`Invoice ${inv.number}`, itemSummary(inv.items)].filter(Boolean).join(': ')
      const lines = [
        entry(party, inv.total, true, `<ISPARTYLEDGER>Yes</ISPARTYLEDGER>${bill(inv.number, inv.total, true, 'New Ref')}`),
        entry(ledgers.sales, inv.taxable, false),
      ]
      if (inv.cgst) lines.push(entry(ledgers.cgst, inv.cgst, false))
      if (inv.sgst) lines.push(entry(ledgers.sgst, inv.sgst, false))
      if (inv.igst) lines.push(entry(ledgers.igst, inv.igst, false))
      messages.push(
        `<VOUCHER VCHTYPE="Sales" ACTION="Create">` +
          `<DATE>${tallyDate(inv.invoice_date)}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>` +
          `<VOUCHERNUMBER>${xmlEscape(inv.number)}</VOUCHERNUMBER><REFERENCE>${xmlEscape(inv.number)}</REFERENCE>` +
          `<PARTYLEDGERNAME>${xmlEscape(party)}</PARTYLEDGERNAME><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>` +
          `<NARRATION>${xmlEscape(narration.slice(0, 500))}</NARRATION>` +
          lines.join('') +
          `</VOUCHER>`,
      )
      sales++
    }

    if (inv.status === 'paid') {
      const paidDay = inv.paid_at ? indiaDay(inv.paid_at) : inv.invoice_date
      if (inRange(paidDay)) {
        const how = [inv.payment_method, inv.transaction_id ? `ref ${inv.transaction_id}` : ''].filter(Boolean).join(', ')
        const narration = `Payment for invoice ${inv.number}${how ? ` (${how})` : ''}`
        messages.push(
          `<VOUCHER VCHTYPE="Receipt" ACTION="Create">` +
            `<DATE>${tallyDate(paidDay)}</DATE><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>` +
            `<PARTYLEDGERNAME>${xmlEscape(party)}</PARTYLEDGERNAME><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>` +
            `<NARRATION>${xmlEscape(narration.slice(0, 500))}</NARRATION>` +
            entry(party, inv.total, false, `<ISPARTYLEDGER>Yes</ISPARTYLEDGER>${bill(inv.number, inv.total, false, 'Agst Ref')}`) +
            entry(ledgers.receipt, inv.total, true) +
            `</VOUCHER>`,
        )
        receipts++
      }
    }
  }
  return { xml: envelope('Vouchers', messages), sales, receipts }
}
