// ============================================================
// /api/email (migration 077)
//   GET  ?contact_id= | ?invoice_id= | ?quotation_id=     (any member)
//        what the email dialog needs: whether email is set up, the
//        contact's address, a draft subject/body for a document, and
//        the contact's past emails.
//   POST { to, subject, body, contact_id?, invoice_id?, quotation_id? }
//        sends one email (agent+). An invoice or quotation goes as a
//        PDF attachment. Every attempt is recorded in `emails`.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import {
  EmailError,
  emailConfigured,
  isValidEmail,
  MAX_BODY,
  MAX_SUBJECT,
  sendEmail,
  type EmailAttachment,
} from '@/lib/email/resend'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { ensurePdf, INVOICE_COLUMNS, loadInvoiceSettings, type InvoiceRow } from '@/lib/invoices/issue'
import { ensureQuotePdf, QUOTE_COLUMNS, type QuotationRow } from '@/lib/quotations/quotes'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HISTORY_COLUMNS = 'id, to_email, subject, body, attachment_name, status, error, created_at'

type Db = ReturnType<typeof supabaseAdmin>

type Doc =
  | { kind: 'invoice'; row: InvoiceRow }
  | { kind: 'quotation'; row: QuotationRow }

function uuidOrNull(v: unknown): string | null {
  return typeof v === 'string' && UUID_RE.test(v) ? v : null
}

async function loadDoc(db: Db, accountId: string, invoiceId: string | null, quotationId: string | null): Promise<Doc | null> {
  if (invoiceId) {
    const { data } = await db.from('invoices').select(INVOICE_COLUMNS).eq('id', invoiceId).eq('account_id', accountId).maybeSingle()
    return data ? { kind: 'invoice', row: data as InvoiceRow } : null
  }
  if (quotationId) {
    const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', quotationId).eq('account_id', accountId).maybeSingle()
    return data ? { kind: 'quotation', row: data as QuotationRow } : null
  }
  return null
}

function sellerName(doc: Doc): string {
  return doc.row.seller.tradeName || doc.row.seller.legalName
}

/** Subject and body to start from for a document; the member edits them. */
function draftFor(doc: Doc): { subject: string; body: string } {
  const name = sellerName(doc)
  const customer = doc.row.customer_name?.trim()
  const greeting = customer ? `Dear ${customer},` : 'Hello,'
  if (doc.kind === 'invoice') {
    return {
      subject: `Invoice ${doc.row.number} from ${name}`,
      body: `${greeting}\n\nPlease find attached invoice ${doc.row.number}.\n\nThank you for your business.\n\nRegards,\n${name}`,
    }
  }
  return {
    subject: `Quotation ${doc.row.number} from ${name}`,
    body: `${greeting}\n\nPlease find attached our quotation ${doc.row.number}, valid until ${doc.row.valid_until}.\n\nLet us know if you have any questions.\n\nRegards,\n${name}`,
  }
}

async function contactEmail(db: Db, accountId: string, contactId: string | null): Promise<string | null> {
  if (!contactId) return null
  const { data } = await db.from('contacts').select('email').eq('id', contactId).eq('account_id', accountId).maybeSingle()
  const email = (data as { email?: string | null } | null)?.email?.trim()
  return email || null
}

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const db = supabaseAdmin()
    const doc = await loadDoc(db, accountId, uuidOrNull(url.searchParams.get('invoice_id')), uuidOrNull(url.searchParams.get('quotation_id')))
    const contactId = uuidOrNull(url.searchParams.get('contact_id')) ?? doc?.row.contact_id ?? null

    let history: unknown[] = []
    if (contactId) {
      const { data } = await db
        .from('emails')
        .select(HISTORY_COLUMNS)
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: false })
        .limit(20)
      history = data ?? []
    }

    return NextResponse.json({
      configured: emailConfigured(),
      to: await contactEmail(db, accountId, contactId),
      draft: doc ? draftFor(doc) : null,
      attachment: doc ? `${doc.row.number}.pdf` : null,
      history,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const limit = checkRateLimit(`email:${userId}`, RATE_LIMITS.email)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const to = typeof body.to === 'string' ? body.to.trim() : ''
    const subject = typeof body.subject === 'string' ? body.subject.replace(/[\r\n]+/g, ' ').trim() : ''
    const text = typeof body.body === 'string' ? body.body.trim() : ''

    if (!isValidEmail(to)) return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
    if (!subject) return NextResponse.json({ error: 'Add a subject.' }, { status: 400 })
    if (subject.length > MAX_SUBJECT) return NextResponse.json({ error: 'The subject is too long.' }, { status: 400 })
    if (!text) return NextResponse.json({ error: 'Write a message.' }, { status: 400 })
    if (text.length > MAX_BODY) return NextResponse.json({ error: 'The message is too long.' }, { status: 400 })
    if (!emailConfigured()) {
      return NextResponse.json({ error: 'Email is not set up yet for this CRM.' }, { status: 503 })
    }

    const db = supabaseAdmin()
    const invoiceId = uuidOrNull(body.invoice_id)
    const quotationId = uuidOrNull(body.quotation_id)
    const doc = await loadDoc(db, accountId, invoiceId, quotationId)
    if ((invoiceId || quotationId) && !doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    let contactId = uuidOrNull(body.contact_id) ?? doc?.row.contact_id ?? null
    if (contactId) {
      const { data } = await db.from('contacts').select('id').eq('id', contactId).eq('account_id', accountId).maybeSingle()
      if (!data) contactId = null
    }

    // The business's name and reply address: invoice settings first,
    // then the account name and the sender's own login email.
    const settings = await loadInvoiceSettings(db, accountId)
    let fromName = settings?.tradeName || settings?.legalName || ''
    if (!fromName) {
      const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
      fromName = (data as { name?: string } | null)?.name ?? ''
    }
    const { data: auth } = await supabase.auth.getUser()
    const replyTo = settings?.email?.trim() || auth.user?.email || null

    let attachment: EmailAttachment | null = null
    if (doc) {
      const withPdf =
        doc.kind === 'invoice' ? await ensurePdf(db, accountId, doc.row) : await ensureQuotePdf(db, accountId, doc.row)
      const { data: file, error: dlError } = await db.storage.from(PRIVATE_FILES_BUCKET).download(withPdf.pdf_path!)
      if (dlError || !file) return NextResponse.json({ error: 'Could not read the PDF.' }, { status: 500 })
      attachment = {
        filename: `${doc.row.number}.pdf`,
        content: Buffer.from(await file.arrayBuffer()).toString('base64'),
      }
    }

    let providerId: string | null = null
    let error: string | null = null
    try {
      providerId = await sendEmail({
        fromName,
        to,
        replyTo,
        subject,
        text,
        attachments: attachment ? [attachment] : undefined,
      })
    } catch (err) {
      error = err instanceof Error ? err.message : 'Email not sent.'
      if (!(err instanceof EmailError)) console.error('[email] send failed:', err)
    }

    const { data: saved, error: saveError } = await db
      .from('emails')
      .insert({
        account_id: accountId,
        contact_id: contactId,
        invoice_id: doc?.kind === 'invoice' ? doc.row.id : null,
        quotation_id: doc?.kind === 'quotation' ? doc.row.id : null,
        sent_by: userId,
        to_email: to,
        reply_to: replyTo,
        subject,
        body: text,
        attachment_name: attachment?.filename ?? null,
        status: error ? 'failed' : 'sent',
        provider_id: providerId,
        error,
      })
      .select(HISTORY_COLUMNS)
      .single()
    if (saveError) console.error('[email] could not record email:', saveError.message)

    if (error) return NextResponse.json({ error, email: saved ?? null }, { status: 502 })
    return NextResponse.json({ email: saved ?? null })
  } catch (err) {
    return toErrorResponse(err)
  }
}
