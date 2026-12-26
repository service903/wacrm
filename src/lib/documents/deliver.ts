// Sending a document on both channels: WhatsApp when a number is connected,
// and email when the customer has an email address and the business has
// email copies switched on (Settings > Invoices, migration 109).
//
// The email goes through the CRM mailbox (sendThreadEmail), so a copy with
// the PDF stays in the Email inbox and the customer's reply comes back to
// the same conversation.

import type { SupabaseClient } from '@supabase/supabase-js'

import { hasWhatsApp } from '@/lib/compliance/reminders'
import { emailConfigured, EmailError, isValidEmail } from '@/lib/email/resend'
import { mailDomain } from '@/lib/email/mailbox'
import { sendThreadEmail } from '@/lib/email/store'
import { serviceFromItems } from '@/lib/invoices/service-name'
import { docLabel, INVOICE_COLUMNS, loadInvoiceSettings, type InvoiceRow } from '@/lib/invoices/issue'
import { ensurePayToken, payPageUrl } from '@/lib/invoices/reminders'
import { QUOTE_COLUMNS, quoteSigningOn, type QuotationRow } from '@/lib/quotations/quotes'

import { documentEmail, EMAIL_DOC_KINDS, type EmailDocKind } from './email-text'

export type ChannelStatus = 'sent' | 'failed' | 'skipped'
/** Why a channel was skipped; shown in plain words by the app. */
export type SkipReason = 'not_connected' | 'no_chat' | 'no_email' | 'off' | 'not_setup'

export interface ChannelResult {
  status: ChannelStatus
  /** The error when failed, the SkipReason when skipped, else null. */
  detail: string | null
}
export interface EmailResult extends ChannelResult {
  to: string | null
}
export interface Delivery {
  whatsapp: ChannelResult
  email: EmailResult
}

export const SENT: ChannelResult = { status: 'sent', detail: null }
export const skipped = (reason: SkipReason): ChannelResult => ({ status: 'skipped', detail: reason })
export const failed = (error: string): ChannelResult => ({ status: 'failed', detail: error.slice(0, 300) })

export { hasWhatsApp }

/** True when at least one channel reached the customer. */
export function delivered(d: Delivery): boolean {
  return d.whatsapp.status === 'sent' || d.email.status === 'sent'
}

/** One line for an API error when neither channel reached the customer. */
export function deliveryError(d: Delivery): string {
  if (d.whatsapp.status === 'failed' && d.whatsapp.detail) return d.whatsapp.detail
  if (d.email.status === 'failed' && d.email.detail) return d.email.detail
  if (d.whatsapp.detail === 'not_connected') {
    return d.email.detail === 'no_email'
      ? 'WhatsApp is not connected and the customer has no email address.'
      : 'WhatsApp is not connected, and email copies are off or not set up.'
  }
  return d.email.detail === 'no_email' ? 'The customer has no WhatsApp chat or email address.' : 'Not sent.'
}

/** Which documents the business sends by email too. Empty if migration 109 has not been run. */
export async function emailDocTypes(db: SupabaseClient, accountId: string): Promise<Set<EmailDocKind>> {
  const { data, error } = await db.from('invoice_settings').select('email_docs').eq('account_id', accountId).maybeSingle()
  if (error) return new Set()
  // No settings row yet: the default (all on).
  const list = data ? (data as { email_docs?: unknown }).email_docs : EMAIL_DOC_KINDS
  return new Set((Array.isArray(list) ? list : []).filter((k): k is EmailDocKind => EMAIL_DOC_KINDS.includes(k as EmailDocKind)))
}

/** Addresses that can never receive mail (demo data): sending to them only bounces. */
const RESERVED_DOMAIN = /@(?:[^@]+\.)?(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/

export const cleanEmail = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return s && s.length <= 254 && isValidEmail(s) && !RESERVED_DOMAIN.test(s) ? s : null
}

/** The customer's email: their contact's, else the one typed on this document. */
export async function recipient(db: SupabaseClient, accountId: string, contactId: string | null, typed: string | null): Promise<string | null> {
  if (contactId) {
    const { data } = await db.from('contacts').select('email').eq('id', contactId).eq('account_id', accountId).maybeSingle()
    const email = cleanEmail((data as { email?: string | null } | null)?.email)
    if (email) return email
  }
  return cleanEmail(typed)
}

/** The fields read from an invoice or a quotation. */
type DocRow = Pick<InvoiceRow, 'id' | 'number' | 'doc_type' | 'contact_id' | 'seller' | 'customer_name' | 'total'> & {
  status: string
  invoice_date?: string
  quote_date?: string
  valid_until?: string
  due_date?: string | null
  pay_token?: string | null
  email_to?: string | null
}

/**
 * Emails an invoice, quotation or payment reminder with the PDF attached.
 * Never throws. `force` sends even when that document type is switched
 * off (a staff member asked for it in the popup). `to` overrides the
 * address (the popup's "Add email").
 */
export async function emailDocument(
  db: SupabaseClient,
  accountId: string,
  args: { kind: EmailDocKind; id: string; userId?: string | null; to?: string | null; force?: boolean },
): Promise<EmailResult> {
  const none = (r: ChannelResult, to: string | null = null): EmailResult => ({ ...r, to })
  try {
    const prepared = await prepareDocumentEmail(db, accountId, args)
    if ('skip' in prepared) return prepared.skip
    const { row, to, mail, table } = prepared

    // Later emails about the same document go in the same conversation.
    const { data: prior } = await db
      .from('email_messages')
      .select('thread_id')
      .eq('account_id', accountId)
      .eq(args.kind === 'quotation' ? 'quotation_id' : 'invoice_id', row.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    let result: { error: string | null }
    try {
      result = await sendThreadEmail(db, {
        accountId,
        userId: args.userId ?? null,
        userEmail: null,
        threadId: (prior as { thread_id?: string } | null)?.thread_id ?? null,
        to,
        subject: mail.subject,
        body: mail.text,
        html: mail.html,
        contactId: row.contact_id,
        invoiceId: args.kind === 'quotation' ? null : row.id,
        quotationId: args.kind === 'quotation' ? row.id : null,
      })
    } catch (err) {
      result = { error: err instanceof Error ? err.message : 'Email not sent.' }
    }

    const now = new Date().toISOString()
    const ok = !result.error
    const patch: Record<string, unknown> =
      args.kind === 'reminder'
        ? { email_to: to, reminder_email_error: ok ? null : result.error!.slice(0, 300), ...(ok ? { reminder_emailed_at: now } : {}) }
        : { email_to: to, email_error: ok ? null : result.error!.slice(0, 300), ...(ok ? { emailed_at: now } : {}) }
    await db.from(table).update(patch).eq('id', row.id)
    if (ok && args.kind === 'quotation') {
      await db.from('signature_requests').update({ sent_at: now }).eq('quotation_id', row.id).eq('status', 'pending').is('sent_at', null)
    }
    return ok ? none(SENT, to) : none(failed(result.error!), to)
  } catch (err) {
    if (!(err instanceof EmailError)) console.error('[documents] email failed:', err)
    return none(failed(err instanceof Error ? err.message : 'Email not sent.'))
  }
}

/**
 * Works out the email a document would get: the address and the exact
 * subject and text. Used by emailDocument and by the "Check before
 * sending" preview, so both always show the same thing.
 */
export async function prepareDocumentEmail(
  db: SupabaseClient,
  accountId: string,
  args: { kind: EmailDocKind; id: string; to?: string | null; force?: boolean; preview?: boolean },
): Promise<
  | { skip: EmailResult }
  | { row: DocRow; to: string; mail: { subject: string; text: string; html: string }; table: 'quotations' | 'invoices' }
> {
  const none = (r: ChannelResult, to: string | null = null) => ({ skip: { ...r, to } })
  if (!args.force && !(await emailDocTypes(db, accountId)).has(args.kind)) return none(skipped('off'))
  if (!emailConfigured() || !mailDomain()) return none(skipped('not_setup'))

  const table = args.kind === 'quotation' ? 'quotations' : 'invoices'
  const cols: string = args.kind === 'quotation' ? `${QUOTE_COLUMNS}, email_to` : `${INVOICE_COLUMNS}, due_date, pay_token, email_to`
  const { data, error } = await db.from(table).select(cols).eq('id', args.id).eq('account_id', accountId).maybeSingle()
  if (error || !data) return none(failed(error ? 'Run migration 109 in Supabase first.' : 'Document not found.'))
  const row = data as unknown as DocRow

  const to = cleanEmail(args.to) ?? (await recipient(db, accountId, row.contact_id, row.email_to ?? null))
  if (!to) return none(skipped('no_email'))

  const settings = await loadInvoiceSettings(db, accountId)
  const seller = row.seller as { legalName?: string; tradeName?: string | null } | null
  const business = seller?.tradeName || seller?.legalName || settings?.tradeName || settings?.legalName || ''
  let payLink: string | null = null
  if (args.kind !== 'quotation' && row.status === 'unpaid') {
    payLink = await ensurePayToken(db, { id: row.id, pay_token: row.pay_token ?? null })
      .then(payPageUrl)
      .catch(() => null)
  }
  let signLink: string | null = null
  if (args.kind === 'quotation' && row.status === 'open' && (await quoteSigningOn(db, accountId))) {
    // A preview makes no signing request: the list would show it as sent.
    if (args.preview) signLink = '(private signing link)'
    else {
      const { quoteSignRequest, signPageUrl } = await import('@/lib/esign/esign')
      signLink = signPageUrl((await quoteSignRequest(db, accountId, data as unknown as QuotationRow, null)).token)
    }
  }
  const mail = documentEmail({
    kind: args.kind,
    title: args.kind === 'quotation' ? 'Quotation' : docLabel(row.doc_type),
    number: row.number,
    date: (args.kind === 'quotation' ? row.quote_date : row.invoice_date) ?? '',
    total: Number(row.total),
    customerName: row.customer_name ?? '',
    business,
    status: row.status,
    dueOrValid: args.kind === 'quotation' ? (row.valid_until ?? null) : (row.due_date ?? null),
    payLink,
    signLink,
    service: args.kind === 'quotation' ? serviceFromItems((data as unknown as QuotationRow).items) : null,
    color: settings?.brandColor ?? null,
  })
  return { row, to, mail, table }
}

/**
 * Saves an email address typed in the popup: on the contact when it has
 * none, and on the document, so later emails find it.
 */
export async function saveCustomerEmail(
  db: SupabaseClient,
  accountId: string,
  kind: EmailDocKind,
  id: string,
  email: string,
): Promise<boolean> {
  const table = kind === 'quotation' ? 'quotations' : 'invoices'
  const { data } = await db.from(table).select('contact_id').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) return false
  const contactId = (data as { contact_id: string | null }).contact_id
  if (contactId) {
    const { data: c } = await db.from('contacts').select('email').eq('id', contactId).eq('account_id', accountId).maybeSingle()
    if (!cleanEmail((c as { email?: string | null } | null)?.email)) {
      await db.from('contacts').update({ email }).eq('id', contactId).eq('account_id', accountId)
    }
  }
  await db.from(table).update({ email_to: email }).eq('id', id)
  return true
}
