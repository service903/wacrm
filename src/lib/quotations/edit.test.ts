import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ db: null as unknown, send: vi.fn() }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: h.send }))
vi.mock('@/lib/payments/create-request', () => ({ createPaymentRequest: vi.fn(), loadPaymentSettings: async () => null }))
vi.mock('@/lib/integrations/document-sync', () => ({ syncLater: vi.fn() }))

import { indiaDate } from '@/lib/invoices/gst'
import { issueInvoice, rowToSettings } from '@/lib/invoices/issue'

import { addDays, dispatchQuotationTap, editQuotation, quoteReplyId, type QuotationRow } from './quotes'

const ID = '0b6f6a52-5d0e-4c55-9a4f-2f4f0f7c1a10'
type Update = { table: string; patch: Record<string, unknown>; filters: [string, unknown][] }

/** Enough of Supabase: rows by table, and a record of every write. */
function fakeDb(rows: Record<string, Record<string, unknown> | null>) {
  const updates: Update[] = []
  const inserts: Record<string, unknown>[] = []
  const db = {
    rpc: async () => ({ data: 7, error: null }),
    storage: {
      from: () => ({
        download: async () => ({ data: null, error: { message: 'none' } }),
        upload: async () => ({ error: null }),
      }),
    },
    from(table: string) {
      const filters: [string, unknown][] = []
      let patch: Record<string, unknown> | null = null
      const result = () => {
        const row = rows[table] ?? null
        const hit = row && filters.every(([k, v]) => !(k in row) || row[k] === v) ? { ...row, ...(patch ?? {}) } : null
        if (patch) {
          updates.push({ table, patch, filters })
          if (hit) rows[table] = hit
        }
        return hit
      }
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => (filters.push([k, v]), q),
        is: (k: string, v: unknown) => (filters.push([k, v]), q),
        not: () => q,
        limit: () => q,
        update: (p: Record<string, unknown>) => ((patch = p), q),
        insert: (p: Record<string, unknown>) => (inserts.push(p), (rows[table] = { id: 'new', ...p }), q),
        single: async () => ({ data: result(), error: null }),
        maybeSingle: async () => ({ data: result(), error: null }),
        then: (ok: (v: unknown) => unknown) => {
          const r = result()
          return Promise.resolve({ data: r ? [r] : [], error: null }).then(ok)
        },
      }
      return q
    },
  }
  return { db: db as never, updates, inserts, rows }
}

const settings = rowToSettings({ legal_name: 'Zenith', gst_registered: true, address: 'Kochi', state_code: '32' })
const today = indiaDate()
const quote = {
  id: ID,
  number: 'QT/26-27/0004',
  fy: '2026-27',
  seq: 4,
  quote_date: today,
  valid_until: addDays(today, 15),
  status: 'open',
  contact_id: 'c1',
  conversation_id: 'chat1',
  customer_name: 'Tino Jose',
  customer_phone: '+91 98765 43210',
  customer_address: '',
  place_of_supply: '32',
  items: [],
  total: 118000,
  notes: '',
  pdf_path: 'old.pdf',
  sent_at: '2026-12-22T05:00:00Z',
  invoice_id: null,
} as unknown as QuotationRow
const edit = {
  customer: { name: 'Tino Jose', phone: '919876543210', gstin: null, address: '12 MG Road\nBengaluru, Karnataka 560001' },
  placeOfSupply: '29',
  lines: [{ name: 'Website', quantity: 2, unitPrice: 118000, gstRate: 18 }],
  notes: '',
  validDays: 30,
}

beforeEach(() => h.send.mockClear())

describe('editQuotation', () => {
  it('keeps the number, works the totals out again and asks to be sent again', async () => {
    const f = fakeDb({ quotations: { ...quote }, signature_requests: { id: 's1', quotation_id: ID, status: 'pending' } })
    const saved = await editQuotation(f.db, 'a1', settings, quote, edit)
    expect(saved.number).toBe('QT/26-27/0004')
    expect(saved.customer_address).toContain('Bengaluru')
    expect(saved).toMatchObject({ total: 236000, taxable: 200000, igst: 36000, cgst: 0, valid_until: addDays(today, 30), sent_at: null })
    // Same customer number, so the chat stays.
    expect(saved.conversation_id).toBe('chat1')
    expect(saved.pdf_path).toContain('QT-26-27-0004.pdf')
    // The old signing link is withdrawn, and nothing goes to the customer.
    expect(f.rows.signature_requests).toMatchObject({ status: 'cancelled' })
    expect(h.send).not.toHaveBeenCalled()
  })
  it('unlinks the chat when the number changes', async () => {
    const f = fakeDb({ quotations: { ...quote } })
    const saved = await editQuotation(f.db, 'a1', settings, quote, { ...edit, customer: { ...edit.customer, phone: '+91 90000 00000' } })
    expect(saved).toMatchObject({ conversation_id: null, contact_id: null })
  })
  it('refuses accepted, cancelled and invoiced quotations', async () => {
    const f = fakeDb({ quotations: { ...quote } })
    for (const q of [{ ...quote, status: 'accepted' }, { ...quote, status: 'cancelled' }, { ...quote, invoice_id: 'i1' }]) {
      await expect(editQuotation(f.db, 'a1', settings, q as QuotationRow, edit)).rejects.toThrow('Only an open quotation')
    }
    expect(f.updates).toHaveLength(0)
  })
  it('refuses when the customer accepted it in the meantime', async () => {
    const f = fakeDb({ quotations: { ...quote, status: 'accepted' } })
    await expect(editQuotation(f.db, 'a1', settings, quote, edit)).rejects.toThrow('Only an open quotation')
  })
  it('refuses a last valid day in the past', async () => {
    const f = fakeDb({ quotations: { ...quote } })
    const old = { ...quote, quote_date: addDays(today, -40) }
    await expect(editQuotation(f.db, 'a1', settings, old, { ...edit, validDays: 15 })).rejects.toThrow('Increase the valid days')
  })
})

describe('Accept on an older copy', () => {
  const tap = () => dispatchQuotationTap({ accountId: 'a1', conversationId: 'chat1', replyId: quoteReplyId.accept(ID) })
  it('does not accept a quotation edited since it was sent', async () => {
    const f = fakeDb({ quotations: { ...quote, sent_at: null } })
    h.db = f.db
    expect(await tap()).toBe(true)
    expect(f.rows.quotations).toMatchObject({ status: 'open' })
    expect(h.send.mock.calls[0][2].contentText).toContain('has been updated')
  })
  it('still accepts one that was sent', async () => {
    const f = fakeDb({ quotations: { ...quote } })
    h.db = f.db
    await tap()
    expect(f.rows.quotations).toMatchObject({ status: 'accepted' })
  })
})

describe('invoices made by the CRM itself', () => {
  const contact = { id: 'c1', company: null, address_line: '12 MG Road', city: 'Bengaluru', state_code: '29', postal_code: '560001' }
  const input = {
    contactId: 'c1',
    customer: { name: 'Tino Jose', phone: null },
    lines: [{ name: 'Website', quantity: 1, unitPrice: 118000, gstRate: 18 }],
    paid: { method: null, transactionId: null, paidAt: new Date().toISOString() },
  }
  it('take the address and state from the contact', async () => {
    const f = fakeDb({ contacts: contact })
    const inv = await issueInvoice(f.db, 'a1', settings, { ...input, fillFromContact: true })
    expect(inv).toMatchObject({ customer_address: '12 MG Road\nBengaluru, Karnataka 560001', place_of_supply: '29', igst: 18000, total: 118000 })
  })
  it('typed invoices are left as typed', async () => {
    const f = fakeDb({ contacts: contact })
    const inv = await issueInvoice(f.db, 'a1', settings, input)
    expect(inv).toMatchObject({ customer_address: '', place_of_supply: '32' })
  })
  it('keep IGST on an export when there is no LUT', async () => {
    const f = fakeDb({ contacts: { id: 'c1', address_line: 'Al Quoz', state_code: '96', country: 'UAE' } })
    const inv = await issueInvoice(f.db, 'a1', settings, { ...input, fillFromContact: true })
    expect(inv).toMatchObject({ export_type: 'igst', customer_country: 'UAE', igst: 18000 })
  })
})
