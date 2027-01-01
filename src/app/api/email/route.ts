// ============================================================
// /api/email (migrations 077, 078)
//   GET  ?contact_id= | ?invoice_id= | ?quotation_id=     (any member)
//        ?company_id=  every address saved for a company (migration 136)
//        ?invite_email=  platform operators: the sign-up invite draft
//        what the quick email dialog needs: whether email is set up,
//        the contact's address, a draft subject/body for a document,
//        the mailbox signature and the contact's recent conversations.
//   POST { to, subject, body, body_html?, contact_id?, invoice_id?, quotation_id? }
//        sends one email from the CRM mailbox (agent+); same as
//        /api/email/send, kept for the quick dialog.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { companyRecipients } from '@/lib/companies/companies'
import { EmailError, emailConfigured } from '@/lib/email/resend'
import { getOrCreateMailbox, sendThreadEmail } from '@/lib/email/store'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { INVOICE_COLUMNS, type InvoiceRow } from '@/lib/invoices/issue'
import { QUOTE_COLUMNS, type QuotationRow } from '@/lib/quotations/quotes'
import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform'
import { INVITE_SUBJECT, inviteMessage } from '@/lib/platform/invite'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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

/** Subject and body to start from for a document; the member edits them. */
function draftFor(doc: Doc): { subject: string; body: string } {
  const name = doc.row.seller.tradeName || doc.row.seller.legalName
  const customer = doc.row.customer_name?.trim()
  const greeting = customer ? `Dear ${customer},` : 'Hello,'
  if (doc.kind === 'invoice') {
    return {
      subject: `Invoice ${doc.row.number} from ${name}`,
      body: `${greeting}\n\nPlease find attached invoice ${doc.row.number}.\n\nThank you for your business.`,
    }
  }
  return {
    subject: `Quotation ${doc.row.number} from ${name}`,
    body: `${greeting}\n\nPlease find attached our quotation ${doc.row.number}, valid until ${doc.row.valid_until}.\n\nLet us know if you have any questions.`,
  }
}

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const db = supabaseAdmin()
    const inviteEmail = url.searchParams.get('invite_email')
    if (inviteEmail) {
      // Only platform operators invite new companies.
      try {
        await requirePlatformAdmin()
      } catch (err) {
        if (err instanceof NotPlatformAdminError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
        throw err
      }
      const to = inviteEmail.trim().toLowerCase().slice(0, 254)
      const mailbox = emailConfigured() ? await getOrCreateMailbox(db, accountId) : null
      return NextResponse.json({
        configured: emailConfigured(),
        to,
        draft: { subject: INVITE_SUBJECT, body: inviteMessage(url.origin, to) },
        attachment: null,
        signature: mailbox?.signature ?? '',
        history: [],
      })
    }
    const companyId = uuidOrNull(url.searchParams.get('company_id'))
    if (companyId) {
      const { data: company } = await db.from('companies').select('name, email').eq('id', companyId).eq('account_id', accountId).maybeSingle()
      if (!company) return NextResponse.json({ error: 'Company not found.' }, { status: 404 })
      const { data: people } = await db
        .from('contacts')
        .select('id, name, email, job_position')
        .eq('account_id', accountId)
        .eq('company_id', companyId)
        .order('name')
        .limit(500)
      const ids = ((people as { id: string }[] | null) ?? []).map((p) => p.id).slice(0, 100)
      const { data: threads } = ids.length
        ? await db
            .from('email_threads')
            .select('id, subject, snippet, has_inbound, last_message_at')
            .eq('account_id', accountId)
            .in('contact_id', ids)
            .neq('folder', 'trash')
            .order('last_message_at', { ascending: false })
            .limit(10)
        : { data: [] }
      const mailbox = emailConfigured() ? await getOrCreateMailbox(db, accountId) : null
      return NextResponse.json({
        configured: emailConfigured(),
        to: null,
        company: (company as { name: string }).name,
        recipients: companyRecipients(company as { name: string; email: string | null }, people ?? []),
        draft: null,
        attachment: null,
        signature: mailbox?.signature ?? '',
        history: threads ?? [],
      })
    }
    const doc = await loadDoc(db, accountId, uuidOrNull(url.searchParams.get('invoice_id')), uuidOrNull(url.searchParams.get('quotation_id')))
    const contactId = uuidOrNull(url.searchParams.get('contact_id')) ?? doc?.row.contact_id ?? null

    let to: string | null = null
    let history: unknown[] = []
    if (contactId) {
      const { data: c } = await db.from('contacts').select('email').eq('id', contactId).eq('account_id', accountId).maybeSingle()
      to = (c as { email?: string | null } | null)?.email?.trim() || null
      const { data } = await db
        .from('email_threads')
        .select('id, subject, snippet, has_inbound, last_message_at')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .neq('folder', 'trash')
        .order('last_message_at', { ascending: false })
        .limit(10)
      history = data ?? []
    }

    const mailbox = emailConfigured() ? await getOrCreateMailbox(db, accountId) : null
    return NextResponse.json({
      configured: emailConfigured(),
      to,
      draft: doc ? draftFor(doc) : null,
      attachment: doc ? `${doc.row.number}.pdf` : null,
      signature: mailbox?.signature ?? '',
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
    const { data: auth } = await supabase.auth.getUser()
    try {
      const result = await sendThreadEmail(supabaseAdmin(), {
        accountId,
        userId,
        userEmail: auth.user?.email ?? null,
        to: typeof body.to === 'string' ? body.to : '',
        cc: typeof body.cc === 'string' ? body.cc : '',
        bcc: typeof body.bcc === 'string' ? body.bcc : '',
        subject: typeof body.subject === 'string' ? body.subject : '',
        body: typeof body.body === 'string' ? body.body : '',
        html: typeof body.body_html === 'string' ? body.body_html : null,
        contactId: uuidOrNull(body.contact_id),
        invoiceId: uuidOrNull(body.invoice_id),
        quotationId: uuidOrNull(body.quotation_id),
      })
      if (result.error) return NextResponse.json(result, { status: 502 })
      return NextResponse.json(result)
    } catch (err) {
      if (err instanceof EmailError) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
