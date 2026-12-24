import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'

const h = vi.hoisted(() => ({ db: null as unknown, send: vi.fn(), pay: null as unknown, tables: {} as Record<string, Record<string, unknown>[]>, create: vi.fn() }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => h.db }))
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: h.send }))
vi.mock('@/lib/payments/create-request', () => ({ createPaymentRequest: h.create, loadPaymentSettings: async () => h.pay }))
vi.mock('@/lib/integrations/document-sync', () => ({ syncLater: vi.fn() }))
vi.mock('@/lib/notifications/web-push', () => ({ sendPushToAccount: vi.fn() }))
vi.mock('@/lib/auth/account-access', () => ({ getAccountAccessState: async () => ({}), isBlocked: () => false }))
vi.mock('@/lib/compliance/reminders', () => ({ hasWhatsApp: async () => true }))
vi.mock('@/lib/email/resend', () => ({ emailConfigured: () => false, EmailError: class extends Error {}, isValidEmail: () => true }))

import { documentEmail } from '@/lib/documents/email-text'
import { previewDocumentSend } from '@/lib/documents/preview'
import { computeInvoice, indiaDate } from '@/lib/invoices/gst'
import { onPaymentPaid, rowToSettings } from '@/lib/invoices/issue'
import { renderInvoicePdf } from '@/lib/invoices/pdf'
import { addDays, dispatchQuotationTap, editQuotation, quoteReplyId, sendQuotation, type QuotationRow } from '@/lib/quotations/quotes'

import { deliverSignedCopies, loadSignRequest, NEEDS_TEMPLATE, signPageData, signRequest } from './esign'

const QID = '0b6f6a52-5d0e-4c55-9a4f-2f4f0f7c1a10'
const PNG = new Uint8Array(
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
)
type Row = Record<string, unknown>

/** A small in-memory Supabase: tables of rows, filters, and stored files. */
function memoryDb(tables: Record<string, Row[]>) {
  const files = new Map<string, Uint8Array>()
  const db = {
    storage: {
      from: () => ({
        upload: async (p: string, b: Uint8Array) => (files.set(p, b), { error: null }),
        download: async (p: string) => {
          const b = files.get(p)
          return b ? { data: new Blob([b as BlobPart]), error: null } : { data: null, error: { message: 'missing' } }
        },
        createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://files/${p}` }, error: null }),
      }),
    },
    from(table: string) {
      const rows = (tables[table] ??= [])
      const tests: ((r: Row) => boolean)[] = []
      let patch: Row | null = null
      let added: Row[] | null = null
      const run = () => {
        if (added) return added
        const hit = rows.filter((r) => tests.every((f) => f(r)))
        if (patch) hit.forEach((r) => Object.assign(r, patch))
        return hit.map((r) => ({ ...r }))
      }
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        limit: () => q,
        eq: (k: string, v: unknown) => (tests.push((r) => r[k] === v), q),
        is: (k: string, v: unknown) => (tests.push((r) => (r[k] ?? null) === v), q),
        not: (k: string, _op: string, v: unknown) => (tests.push((r) => (r[k] ?? null) !== v), q),
        update: (p: Row) => ((patch = p), q),
        insert: (p: Row | Row[]) => {
          added = (Array.isArray(p) ? p : [p]).map((r) => ({ id: `new-${rows.length}`, status: 'pending', ...r }))
          rows.push(...added)
          return q
        },
        single: async () => ({ data: run()[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
      }
      return q
    },
  }
  return { db: db as never, tables, files }
}

const today = indiaDate()
const totals = computeInvoice([{ name: 'GeM registration', quantity: 1, unitPrice: 1180000, gstRate: 18 }], { sellerState: '32', placeOfSupply: '32', billOfSupply: false })
const seller = { legalName: 'Zenith', tradeName: null, gstRegistered: true, gstin: null, address: 'Kochi', stateCode: '32', phone: null, email: null, bankDetails: '', terms: 'Half in advance.' }
const recent = () => new Date(Date.now() - 60_000).toISOString()
const old = () => new Date(Date.now() - 3 * 86_400_000).toISOString()

function setup(o: { sign?: boolean; inbound?: string; template?: boolean } = {}) {
  const quote = {
    id: QID, account_id: 'a1', number: 'QT/26-27/0004', fy: '26-27', seq: 4, quote_date: today, valid_until: addDays(today, 15),
    doc_type: 'tax_invoice', status: 'open', contact_id: 'c1', conversation_id: 'chat1', seller, customer_name: 'Anu Mathew',
    customer_phone: '919876543210', customer_gstin: null, customer_address: 'Kochi', place_of_supply: '32', items: totals.lines,
    taxable: totals.taxable, cgst: totals.cgst, sgst: totals.sgst, igst: totals.igst, total: totals.total, notes: '',
    pdf_path: null, sent_at: null, send_error: null, payment_id: null, invoice_id: null,
  }
  const m = memoryDb({
    quotations: [quote],
    invoice_settings: [{ account_id: 'a1', legal_name: 'Zenith', trade_name: 'Zenith', state_code: '32', quote_sign: o.sign ?? true, email_docs: [] }],
    conversations: [{ id: 'chat1', account_id: 'a1', contact_id: 'c1', last_inbound_at: o.inbound ?? recent() }],
    contacts: [{ id: 'c1', account_id: 'a1', name: 'Anu Mathew', phone: '919876543210' }],
    esign_settings: o.template ? [{ account_id: 'a1', template_name: 'sign_it', template_language: 'en' }] : [],
    message_templates: [{ account_id: 'a1', name: 'sign_it', language: 'en', status: 'APPROVED', body_text: 'Hi {{1}}, {{2}} sent {{3}}.', buttons: [{ type: 'URL', text: 'Review and sign', url: 'https://crm.example/sign/{{1}}' }] }],
    profiles: [{ account_id: 'a1', user_id: 'u1' }],
  })
  h.db = m.db
  h.tables = m.tables
  return m
}
const quoteOf = (m: ReturnType<typeof setup>) => m.tables.quotations[0] as unknown as QuotationRow
const sent = () => h.send.mock.calls.map((c) => c[2])
const signIt = async (m: ReturnType<typeof setup>) => {
  const req = (await loadSignRequest(m.db, m.tables.signature_requests.at(-1)!.token as string))!
  return signRequest(m.db, req, { name: 'Anu Mathew', signature: PNG, ip: null, userAgent: null })
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SITE_URL = 'https://crm.example'
  h.send.mockReset()
  h.send.mockResolvedValue({ messageId: 'm1' })
  h.pay = null
  h.create.mockReset()
  h.create.mockImplementation(async () => {
    const payments = (h.tables.payments ??= [])
    const row = { id: `p${payments.length + 1}`, account_id: 'a1', status: 'pending', items: [], amount: totals.total, stock_applied: true, conversation_id: 'chat1' }
    payments.push(row)
    return row
  })
})

describe('sending a quotation that has to be signed', () => {
  it('keeps the Accept button when signing is off', async () => {
    const m = setup({ sign: false })
    await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')
    expect(sent()[1].interactivePayload.buttons.map((b: { title: string }) => b.title)).toEqual(['Accept', 'Ask a question'])
    expect(m.tables.signature_requests ?? []).toHaveLength(0)
  })
  it('sends the PDF and one Review and sign button, with the same link when sent again', async () => {
    const m = setup()
    await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')
    await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')
    const s = sent()
    expect(s.map((x) => x.messageType)).toEqual(['document', 'interactive', 'document', 'interactive'])
    expect(s[1].interactivePayload).toMatchObject({ kind: 'link_button', button_text: 'Review and sign' })
    expect(s[1].interactivePayload.url).toMatch(/^https:\/\/crm\.example\/sign\/[\w-]{22}$/)
    expect(s[3].interactivePayload.url).toBe(s[1].interactivePayload.url)
    expect(m.tables.signature_requests).toHaveLength(1)
    expect(m.tables.signature_requests[0].sent_at).toBeTruthy()
  })
  it('uses the approved template in a quiet chat, and says so when there is none', async () => {
    const m = setup({ inbound: old(), template: true })
    expect((await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')).send_error).toBeNull()
    expect(sent()).toHaveLength(1)
    expect(sent()[0]).toMatchObject({ messageType: 'template', templateName: 'sign_it' })
    h.send.mockClear()
    const none = setup({ inbound: old() })
    expect((await sendQuotation(none.db, 'a1', quoteOf(none), 'u1')).send_error).toBe(NEEDS_TEMPLATE)
    expect(h.send).not.toHaveBeenCalled()
  })
  it('previews the same message without making a signing request', async () => {
    const m = setup()
    const p = await previewDocumentSend(m.db, 'a1', 'quotation', QID)
    expect(p.parts.map((x) => x.kind)).toEqual(['document', 'buttons'])
    expect(p.parts[1]).toMatchObject({ buttons: ['Review and sign'] })
    expect(m.tables.signature_requests ?? []).toHaveLength(0)
    const quiet = setup({ inbound: old() })
    const q = await previewDocumentSend(quiet.db, 'a1', 'quotation', QID)
    expect(q.parts).toHaveLength(0)
    expect(q.notes.join(' ')).toContain(NEEDS_TEMPLATE)
  })
  it('answers an old Accept button with the signing link, not an acceptance', async () => {
    const m = setup()
    m.tables.quotations[0].sent_at = recent()
    await dispatchQuotationTap({ accountId: 'a1', conversationId: 'chat1', replyId: quoteReplyId.accept(QID) })
    expect(m.tables.quotations[0].status).toBe('open')
    expect(sent()[0].interactivePayload.kind).toBe('link_button')
  })
})

describe('the signed copy', () => {
  it('goes to the chat at once, accepts the quotation and carries the signature', async () => {
    const m = setup()
    await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')
    h.send.mockClear()
    expect(await signIt(m)).toBeNull()
    expect(m.tables.quotations[0].status).toBe('accepted')
    expect(sent()[0]).toMatchObject({ messageType: 'document', filename: 'Quotation QT-26-27-0004 (signed).pdf' })
    expect(sent()[1].contentText).toContain('Thank you for accepting')
    const req = m.tables.signature_requests[0]
    expect((await PDFDocument.load(m.files.get(req.signed_path as string)!)).getPageCount()).toBe(2)
    expect((await signPageData(m.db, req as never)).copy).toBe('sent')
    // Nothing is sent twice.
    h.send.mockClear()
    await deliverSignedCopies(m.db, 'a1', 'chat1')
    expect(h.send).not.toHaveBeenCalled()
  })
  it('waits for the next message when the chat is quiet', async () => {
    const m = setup()
    await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')
    m.tables.conversations[0].last_inbound_at = old()
    h.send.mockClear()
    expect(await signIt(m)).toBeNull()
    expect(h.send).not.toHaveBeenCalled()
    expect(m.tables.quotations[0].status).toBe('accepted')
    expect((await signPageData(m.db, m.tables.signature_requests[0] as never)).copy).toBe('waiting')
    // The customer writes: both the copy and the next step go.
    await deliverSignedCopies(m.db, 'a1', 'chat1')
    expect(sent().map((s) => s.messageType)).toEqual(['document', 'text'])
  })
  it('is tried again when WhatsApp refuses it', async () => {
    const m = setup()
    await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')
    h.send.mockReset()
    h.send.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ messageId: 'm2' })
    await signIt(m)
    expect(m.tables.signature_requests[0].copy_sent_at).toBeNull()
    await deliverSignedCopies(m.db, 'a1', 'chat1')
    expect(m.tables.signature_requests[0].copy_sent_at).toBeTruthy()
  })
  it('still signs the PDF that was sent after the quotation is drawn again', async () => {
    const m = setup()
    await sendQuotation(m.db, 'a1', quoteOf(m), 'u1')
    m.files.set(m.tables.quotations[0].pdf_path as string, new Uint8Array([1, 2, 3]))
    expect(await signIt(m)).toBeNull()
    expect(m.tables.quotations[0].status).toBe('accepted')
  })
})

describe('asking for payment with the quotation', () => {
  const PAY = { gateway: 'razorpay', configuration_name: 'x', goods_type: 'digital-goods' }
  const send = (m: ReturnType<typeof setup>, askPayment = true) => sendQuotation(m.db, 'a1', quoteOf(m), 'u1', { askPayment })

  it('sends one request for the full total, only when asked', async () => {
    h.pay = PAY
    const m = setup({ sign: false })
    await send(m, false)
    expect(h.create).not.toHaveBeenCalled()
    const row = await send(m)
    expect(row.payment_id).toBe('p1')
    expect(row.paymentError).toBeUndefined()
    const items = h.create.mock.calls[0][2].items as { amount: number; quantity: number }[]
    expect(items.reduce((s, i) => s + i.amount * i.quantity, 0)).toBe(totals.total)
    // Sent again while unpaid: the customer is not asked twice.
    expect((await send(m)).paymentError).toContain('already in the chat')
    expect(h.create).toHaveBeenCalledTimes(1)
  })
  it('says why it cannot go, and still sends the quotation', async () => {
    const m = setup({ sign: false })
    const row = await send(m)
    expect(row.paymentError).toContain('not set up')
    expect(row.delivery?.whatsapp.status).toBe('sent')
    h.pay = PAY
    const quiet = setup({ inbound: old(), template: true })
    expect((await send(quiet)).paymentError).toContain('24 hours')
    expect(h.create).not.toHaveBeenCalled()
  })
  it('shows it in the check window without sending', async () => {
    h.pay = PAY
    const m = setup()
    expect((await previewDocumentSend(m.db, 'a1', 'quotation', QID)).payment).toMatchObject({ part: { buttons: ['Review and pay'] } })
    expect(h.create).not.toHaveBeenCalled()
    h.pay = null
    expect((await previewDocumentSend(m.db, 'a1', 'quotation', QID)).payment).toHaveProperty('reason')
  })
  it('does not ask again after signing or accepting', async () => {
    h.pay = PAY
    const m = setup()
    await send(m)
    expect(await signIt(m)).toBeNull()
    expect(h.create).toHaveBeenCalledTimes(1)
    expect(sent().at(-1).contentText).toContain('payment request we sent above')
    const a = setup({ sign: false })
    await send(a)
    h.create.mockClear()
    await dispatchQuotationTap({ accountId: 'a1', conversationId: 'chat1', replyId: quoteReplyId.accept(QID) })
    expect(a.tables.quotations[0].status).toBe('accepted')
    expect(h.create).not.toHaveBeenCalled()
  })
  it('is accepted when paid, and can still be signed afterwards', async () => {
    h.pay = PAY
    const m = setup()
    m.tables.invoice_settings[0].auto_send = false
    await send(m)
    m.tables.payments[0].status = 'paid'
    await onPaymentPaid('a1', 'p1')
    expect(m.tables.quotations[0].status).toBe('accepted')
    expect(await signIt(m)).toBeNull()
    expect(m.tables.signature_requests[0].status).toBe('signed')
    expect(sent().at(-1).contentText).toContain('received your payment')
  })
  it('marks an invoice the team already made as paid', async () => {
    h.pay = PAY
    const m = setup({ sign: false })
    await send(m)
    m.tables.payments[0].status = 'paid'
    m.tables.quotations[0].invoice_id = 'i1'
    m.tables.invoices = [{ ...m.tables.quotations[0], id: 'i1', number: 'INV/1', invoice_date: today, status: 'unpaid' }]
    await onPaymentPaid('a1', 'p1')
    expect(m.tables.invoices).toHaveLength(1)
    expect(m.tables.invoices[0].status).toBe('paid')
  })
  it('forgets the old request when the quotation is edited', async () => {
    h.pay = PAY
    const m = setup({ sign: false })
    await send(m)
    const settings = { ...rowToSettings({ legal_name: 'Zenith', address: 'Kochi', state_code: '32' }) }
    const saved = await editQuotation(m.db, 'a1', settings, quoteOf(m), {
      customer: { name: 'Anu', phone: '919876543210', gstin: null, address: 'Kochi' }, placeOfSupply: '32', lines: [{ name: 'Visa', quantity: 1, unitPrice: 5000, gstRate: 18 }], notes: '', validDays: 15,
    })
    expect(saved.payment_id).toBeNull()
  })
})

describe('the quotation email', () => {
  it('has the signing link only when there is one', () => {
    const base = { kind: 'quotation' as const, title: 'Quotation', number: 'QT/1', date: today, total: 100, customerName: 'Anu', business: 'Zenith' }
    const mail = documentEmail({ ...base, signLink: 'https://crm.example/sign/x' })
    expect(mail.text).toContain('Review and sign: https://crm.example/sign/x')
    expect(mail.html).toContain('href="https://crm.example/sign/x"')
    expect(documentEmail(base).text).not.toContain('Review and sign')
  })
})

// Not a check: writes a sample to look at when SIGN_SAMPLE_DIR is set.
it.runIf(Boolean(process.env.SIGN_SAMPLE_DIR))('writes a sample', async () => {
  const { writeFile, readFile } = await import('node:fs/promises')
  const { stampSignedPdf } = await import('./pdf')
  const dir = process.env.SIGN_SAMPLE_DIR!
  const sig = new Uint8Array(await readFile(`${dir}/sig.png`))
  for (const [name, terms] of [['short', 'Half in advance.'], ['long', 'A term that goes on.\n'.repeat(27)]]) {
    const pdf = await renderInvoicePdf({
      kind: 'quotation', number: 'QT/26-27/0004', date: today, validUntil: addDays(today, 15), docType: 'tax_invoice',
      seller: { ...seller, legalName: 'Sample Business Consultancy', terms }, customer: { name: 'Anu Mathew', phone: '919876543210', gstin: null, address: 'Kochi' },
      placeOfSupply: '32', totals, paid: null, notes: '', cancelled: false, signature: sig,
    })
    const out = await stampSignedPdf(pdf, sig, { requestId: QID, title: 'Quotation QT/26-27/0004', business: 'Sample', signerName: 'Anu Mathew', signedAt: new Date().toISOString(), ip: null, device: 'Chrome on Android', docHash: 'a'.repeat(64), phone: null, onDocument: true })
    await writeFile(`${dir}/${name}.pdf`, out)
  }
})
