import { describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({ after: vi.fn() }))
vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn() }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))

import type { InvoiceRow } from '@/lib/invoices/issue'
import type { QuotationRow } from '@/lib/quotations/quotes'

import { buildAppsScript, generateSheetKey, SHEET_EVENTS, SHEET_TABS } from './google-sheets'
import { invoiceSheetDocument, quotationSheetDocument, quotationStatus } from './document-sync'

const invoice = {
  id: 'i1',
  number: 'INV/26-27/0007',
  fy: '26-27',
  invoice_date: '2026-12-05',
  doc_type: 'tax_invoice',
  status: 'paid',
  customer_name: 'Anjali',
  customer_phone: '+91 98765 43210',
  customer_gstin: null,
  place_of_supply: '32',
  taxable: 1000000,
  cgst: 90000,
  sgst: 90000,
  igst: 0,
  total: 1180000,
  payment_method: 'upi',
  paid_at: '2026-12-05T08:00:00Z',
  pdf_path: 'account-x/invoices/26-27/INV-26-27-0007.pdf',
  sent_at: '2026-12-05T08:01:00Z',
} as unknown as InvoiceRow

const quote = {
  id: 'q1',
  number: 'QT/26-27/0003',
  fy: '26-27',
  quote_date: '2026-12-01',
  valid_until: '2026-12-16',
  status: 'open',
  customer_name: 'Ravi',
  customer_phone: null,
  customer_gstin: '32AAAAA0000A1Z5',
  taxable: 500000,
  cgst: 45000,
  sgst: 45000,
  igst: 0,
  total: 590000,
  accepted_at: null,
  invoice_id: null,
  pdf_path: null,
  sent_at: null,
} as unknown as QuotationRow

describe('invoice row', () => {
  it('has rupee amounts, Indian dates and the PDF', () => {
    const doc = invoiceSheetDocument(invoice, 'https://signed.example/x')
    expect(doc.row.Number).toBe('INV/26-27/0007')
    expect(doc.row.Date).toBe('05-12-2026')
    expect(doc.row['Total (₹)']).toBe(11800)
    expect(doc.row['CGST (₹)']).toBe(900)
    expect(doc.row['Place of supply']).toBe('Kerala (32)')
    expect(doc.row.Status).toBe('Paid')
    expect(doc.folder).toBe('Invoices 26-27')
    expect(doc.pdf).toEqual({ file_name: 'INV-26-27-0007.pdf', download_url: 'https://signed.example/x' })
  })
})

describe('quotation row', () => {
  it('shows the status as the team sees it', () => {
    expect(quotationStatus(quote, '2026-12-10')).toBe('Open')
    expect(quotationStatus(quote, '2026-12-17')).toBe('Expired')
    expect(quotationStatus({ ...quote, invoice_id: 'x' }, '2026-12-17')).toBe('Invoiced')
    expect(quotationStatus({ ...quote, status: 'cancelled' }, '2026-12-10')).toBe('Cancelled')
  })
  it('has no PDF before one is made', () => {
    const doc = quotationSheetDocument(quote, null, { today: '2026-12-10', invoiceNumber: null })
    expect(doc.pdf).toBeNull()
    expect(doc.row['GST (₹)']).toBe(900)
    expect(doc.folder).toBe('Quotations 26-27')
  })
})

describe('sheet script', () => {
  it('offers invoices and quotations with their own tabs', () => {
    expect(SHEET_EVENTS).toContain('invoice.updated')
    expect(SHEET_EVENTS).toContain('quotation.updated')
    expect(SHEET_TABS['invoice.updated']).toBe('Invoices')
  })
  it('is valid JavaScript and handles documents', () => {
    const script = buildAppsScript(generateSheetKey())
    expect(() => new Function(script)).not.toThrow()
    expect(script).toContain('function saveDocument(')
    expect(script).toContain('function upsertRow(')
  })
})
