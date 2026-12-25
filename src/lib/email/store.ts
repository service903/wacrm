// ============================================================
// CRM mailbox: sending into threads and storing received mail
// (migration 078). Server only; uses the service-role client.
// ============================================================

import { randomUUID } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { ensurePdf, INVOICE_COLUMNS, loadInvoiceSettings, type InvoiceRow } from '@/lib/invoices/issue'
import { ensureReceiptPdf } from '@/lib/invoices/receipt-pdf'
import { ensureProformaPdf, ensureQuotePdf, QUOTE_COLUMNS, type QuotationRow } from '@/lib/quotations/quotes'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

import { emailHtmlDocument, emailHtmlToText, sanitizeEmailHtml } from './rich-html'

import {
  extractEmail,
  extractName,
  htmlToText,
  isValidLocalPart,
  mailboxAddress,
  mailDomain,
  parseOurAddress,
  replyAddress,
  safeFilename,
  slugifyLocalPart,
  snippetOf,
  splitAddresses,
} from './mailbox'
import {
  EmailError,
  getReceivedEmail,
  isValidEmail,
  listReceivedAttachments,
  MAX_BODY,
  MAX_RECIPIENTS,
  MAX_SUBJECT,
  sendEmail,
  type EmailAttachment,
} from './resend'

type Db = SupabaseClient

/** Largest total of attachments on one outgoing email (Resend allows 40 MB base64). */
export const MAX_OUTGOING_ATTACHMENT_BYTES = 25 * 1024 * 1024
/** Largest single received attachment we keep (the private bucket's limit). */
const MAX_STORED_ATTACHMENT_BYTES = 16 * 1024 * 1024
/** HTML bodies past this are kept as text only, to protect database space. */
const MAX_STORED_HTML = 400_000

export interface Mailbox {
  account_id: string
  local_part: string
  display_name: string
  signature: string
  /** Custom sender on a domain verified in Resend (migration 079); null = the mailbox address. */
  from_address: string | null
}

export const MAILBOX_COLUMNS = 'account_id, local_part, display_name, signature, from_address'
export const THREAD_COLUMNS =
  'id, contact_id, subject, folder, has_inbound, has_outbound, starred, unread, participants, snippet, message_count, last_message_at, created_at'
export const MESSAGE_COLUMNS =
  'id, thread_id, direction, from_email, from_name, to_emails, cc_emails, bcc_emails, subject, body_text, body_html, message_id, status, error, sent_by, invoice_id, quotation_id, created_at'

export function outgoingUploadPrefix(accountId: string): string {
  return `account-${accountId}/email/outgoing/`
}

// ------------------------------------------------------------
// Mailbox
// ------------------------------------------------------------

async function businessName(db: Db, accountId: string): Promise<string> {
  const settings = await loadInvoiceSettings(db, accountId)
  const fromSettings = settings?.tradeName || settings?.legalName
  if (fromSettings) return fromSettings
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

/** The account's mailbox, created on first use from the business name. */
export async function getOrCreateMailbox(db: Db, accountId: string): Promise<Mailbox> {
  const { data: existing } = await db.from('email_mailboxes').select(MAILBOX_COLUMNS).eq('account_id', accountId).maybeSingle()
  if (existing) return existing as Mailbox

  const name = await businessName(db, accountId)
  let base = slugifyLocalPart(name.replace(/\s+/g, ''))
  if (!isValidLocalPart(base)) base = `team${accountId.replace(/-/g, '').slice(0, 6)}`
  for (let i = 0; i < 20; i++) {
    const candidate = i === 0 ? base : `${base.slice(0, 36)}${i + 1}`
    const { data, error } = await db
      .from('email_mailboxes')
      .insert({ account_id: accountId, local_part: candidate, display_name: name })
      .select(MAILBOX_COLUMNS)
      .single()
    if (data) return data as Mailbox
    // 23505 on account_id: another request just made it.
    if (error?.code === '23505') {
      const { data: again } = await db.from('email_mailboxes').select(MAILBOX_COLUMNS).eq('account_id', accountId).maybeSingle()
      if (again) return again as Mailbox
      continue
    }
    if (error) throw new EmailError(`Could not set up the mailbox: ${error.message}`, 500)
  }
  throw new EmailError('Could not pick a mailbox address.', 500)
}

// ------------------------------------------------------------
// Sending
// ------------------------------------------------------------

export interface SendInput {
  accountId: string
  userId: string | null
  userEmail: string | null
  threadId?: string | null
  to: string[] | string
  cc?: string[] | string
  bcc?: string[] | string
  subject: string
  body: string
  /** Formatted message from the editor; cleaned here. The text copy is made from it. */
  html?: string | null
  contactId?: string | null
  invoiceId?: string | null
  quotationId?: string | null
  /** With invoiceId: attach its payment receipt instead of the invoice. */
  receipt?: boolean
  /** With quotationId: attach its proforma invoice instead of the quotation. */
  proforma?: boolean
  /** Files uploaded through /api/email/uploads (paths in the private bucket). */
  uploads?: { path: string; filename: string; contentType?: string }[]
}

export interface SendResult {
  threadId: string
  messageId: string | null
  error: string | null
}

async function findContactByEmail(db: Db, accountId: string, email: string): Promise<string | null> {
  const { data } = await db
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .ilike('email', email.replace(/[\\%_]/g, (c) => `\\${c}`))
    .limit(1)
  return (data as { id: string }[] | null)?.[0]?.id ?? null
}

function mergeParticipants(existing: string[], add: string[]): string[] {
  const out = [...existing]
  for (const a of add) if (a && !out.includes(a)) out.push(a)
  return out.slice(0, 20)
}

export async function sendThreadEmail(db: Db, input: SendInput): Promise<SendResult> {
  const domain = mailDomain()
  if (!domain || !process.env.RESEND_API_KEY) throw new EmailError('Email is not set up yet for this CRM.', 503)

  const to = splitAddresses(input.to)
  const cc = splitAddresses(input.cc)
  const bcc = splitAddresses(input.bcc)
  const subject = input.subject.replace(/[\r\n]+/g, ' ').trim()
  // A formatted message (editor) carries its own HTML; the plain text
  // copy is made from the cleaned HTML so both parts say the same.
  const cleanHtml = input.html ? sanitizeEmailHtml(input.html) : ''
  const body = (cleanHtml ? emailHtmlToText(cleanHtml) : input.body).replace(/\s+$/, '')

  if (to.length === 0) throw new EmailError('Add at least one recipient.')
  if ([...to, ...cc, ...bcc].some((e) => !isValidEmail(e))) throw new EmailError('One of the addresses is not valid.')
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) throw new EmailError('Too many recipients.')
  if (!subject) throw new EmailError('Add a subject.')
  if (subject.length > MAX_SUBJECT) throw new EmailError('The subject is too long.')
  if (!body.trim()) throw new EmailError('Write a message.')
  if (body.length > MAX_BODY) throw new EmailError('The message is too long.')

  const mailbox = await getOrCreateMailbox(db, input.accountId)

  // Document to attach.
  let doc: { kind: 'invoice'; row: InvoiceRow } | { kind: 'quotation'; row: QuotationRow } | null = null
  if (input.invoiceId) {
    const { data } = await db.from('invoices').select(INVOICE_COLUMNS).eq('id', input.invoiceId).eq('account_id', input.accountId).maybeSingle()
    if (!data) throw new EmailError('Invoice not found.', 404)
    doc = { kind: 'invoice', row: data as InvoiceRow }
  } else if (input.quotationId) {
    const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', input.quotationId).eq('account_id', input.accountId).maybeSingle()
    if (!data) throw new EmailError('Quotation not found.', 404)
    doc = { kind: 'quotation', row: data as QuotationRow }
  }

  // Thread: the one replied to, or a new one.
  type ThreadLite = { id: string; contact_id: string | null; participants: string[]; folder: string; message_count: number }
  let thread: ThreadLite | null = null
  if (input.threadId) {
    const { data } = await db
      .from('email_threads')
      .select('id, contact_id, participants, folder, message_count')
      .eq('id', input.threadId)
      .eq('account_id', input.accountId)
      .maybeSingle()
    if (!data) throw new EmailError('Conversation not found.', 404)
    thread = data as ThreadLite
  }

  let contactId = input.contactId ?? thread?.contact_id ?? doc?.row.contact_id ?? null
  if (contactId) {
    const { data } = await db.from('contacts').select('id').eq('id', contactId).eq('account_id', input.accountId).maybeSingle()
    if (!data) contactId = null
  }
  if (!contactId) contactId = await findContactByEmail(db, input.accountId, to[0])

  if (!thread) {
    const { data, error } = await db
      .from('email_threads')
      .insert({
        account_id: input.accountId,
        contact_id: contactId,
        subject,
        folder: 'inbox',
        participants: [...to, ...cc],
      })
      .select('id, contact_id, participants, folder, message_count')
      .single()
    if (error || !data) throw new EmailError('Could not start the conversation.', 500)
    thread = data as ThreadLite
  }
  const threadRow = thread!

  // Attachments: the document PDF, then uploaded files.
  const attachments: EmailAttachment[] = []
  const stored: { filename: string; content_type: string; size_bytes: number; storage_path: string }[] = []
  let total = 0
  const addFile = async (path: string, filename: string, contentType: string) => {
    const { data: file, error } = await db.storage.from(PRIVATE_FILES_BUCKET).download(path)
    if (error || !file) throw new EmailError(`Could not read the attachment ${filename}.`, 500)
    const bytes = Buffer.from(await file.arrayBuffer())
    total += bytes.length
    if (total > MAX_OUTGOING_ATTACHMENT_BYTES) throw new EmailError('Attachments are too large (25 MB in total).')
    attachments.push({ filename, content: bytes.toString('base64') })
    stored.push({ filename, content_type: contentType, size_bytes: bytes.length, storage_path: path })
  }
  if (doc?.kind === 'invoice' && input.receipt) {
    const path = await ensureReceiptPdf(db, input.accountId, doc.row)
    await addFile(path, `${doc.row.receipt_number}.pdf`, 'application/pdf')
  } else if (doc?.kind === 'quotation' && input.proforma) {
    const path = await ensureProformaPdf(db, input.accountId, doc.row)
    await addFile(path, `${doc.row.proforma_number}.pdf`, 'application/pdf')
  } else if (doc) {
    const withPdf =
      doc.kind === 'invoice'
        ? await ensurePdf(db, input.accountId, doc.row)
        : await ensureQuotePdf(db, input.accountId, doc.row)
    await addFile(withPdf.pdf_path!, `${doc.row.number}.pdf`, 'application/pdf')
  }
  const prefix = outgoingUploadPrefix(input.accountId)
  for (const u of input.uploads ?? []) {
    if (typeof u.path !== 'string' || !u.path.startsWith(prefix) || u.path.includes('..')) {
      throw new EmailError('Attachment not found.', 400)
    }
    await addFile(u.path, safeFilename(u.filename || u.path.split('/').pop() || 'file'), u.contentType || 'application/octet-stream')
  }

  // Threading headers: answer the latest message that has a Message-ID.
  const headers: Record<string, string> = {}
  const { data: prior } = await db
    .from('email_messages')
    .select('message_id')
    .eq('thread_id', threadRow.id)
    .not('message_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(10)
  const priorIds = ((prior as { message_id: string }[] | null) ?? []).map((p) => p.message_id).filter(Boolean)
  if (priorIds.length) {
    headers['In-Reply-To'] = priorIds[0]
    headers['References'] = [...priorIds].reverse().join(' ')
  }

  const fromAddress = mailbox.from_address || mailboxAddress(mailbox.local_part, domain)
  const fromName = mailbox.display_name || (await businessName(db, input.accountId))

  let providerId: string | null = null
  let error: string | null = null
  try {
    providerId = await sendEmail({
      fromName,
      fromAddress,
      to,
      cc,
      bcc,
      replyTo: replyAddress(mailbox.local_part, threadRow.id, domain),
      subject,
      text: body,
      ...(cleanHtml ? { html: emailHtmlDocument(cleanHtml) } : {}),
      attachments,
      headers,
    })
  } catch (err) {
    error = err instanceof Error ? err.message : 'Email not sent.'
    if (!(err instanceof EmailError)) console.error('[email] send failed:', err)
  }

  const now = new Date().toISOString()
  const { data: msg, error: saveError } = await db
    .from('email_messages')
    .insert({
      account_id: input.accountId,
      thread_id: threadRow.id,
      direction: 'out',
      from_email: fromAddress,
      from_name: fromName,
      to_emails: to,
      cc_emails: cc,
      bcc_emails: bcc,
      subject,
      body_text: body,
      body_html: cleanHtml || null,
      message_id: null,
      in_reply_to: headers['In-Reply-To'] ?? null,
      provider_id: providerId,
      status: error ? 'failed' : 'sent',
      error,
      sent_by: input.userId,
      invoice_id: doc?.kind === 'invoice' ? doc.row.id : null,
      quotation_id: doc?.kind === 'quotation' ? doc.row.id : null,
      created_at: now,
    })
    .select('id')
    .single()
  if (saveError) console.error('[email] could not record message:', saveError.message)

  const messageId = (msg as { id: string } | null)?.id ?? null
  if (messageId && stored.length) {
    await db.from('email_attachments').insert(stored.map((s) => ({ ...s, account_id: input.accountId, message_id: messageId })))
  }

  await db
    .from('email_threads')
    .update({
      has_outbound: true,
      contact_id: contactId,
      participants: mergeParticipants(threadRow.participants ?? [], [...to, ...cc]),
      snippet: snippetOf(body),
      message_count: (threadRow.message_count ?? 0) + 1,
      last_message_at: now,
      folder: threadRow.folder === 'trash' ? 'inbox' : threadRow.folder,
    })
    .eq('id', threadRow.id)

  return { threadId: threadRow.id, messageId, error }
}

// ------------------------------------------------------------
// Receiving
// ------------------------------------------------------------

export interface InboundResult {
  stored: boolean
  reason?: string
  accountId?: string
  threadId?: string
}

/** Message-IDs named in In-Reply-To and References. */
function referencedIds(headers: Record<string, string>): string[] {
  const raw = `${headers['in-reply-to'] ?? ''} ${headers['references'] ?? ''}`
  return [...new Set(raw.match(/<[^<>\s]+>/g) ?? [])]
}

/**
 * Stores one received email: finds the mailbox it was sent to, the
 * thread (by the +t<thread> tag, else by In-Reply-To/References), the
 * contact (by sender address), and copies attachments into private
 * storage. Safe to call twice for the same email.
 */
export async function storeInboundEmail(
  db: Db,
  event: { email_id: string; to?: string[]; cc?: string[]; received_for?: string[] },
): Promise<InboundResult> {
  const domain = mailDomain()
  if (!domain) return { stored: false, reason: 'no mail domain' }

  // Which of our mailboxes is it for?
  const candidates = [...(event.received_for ?? []), ...(event.to ?? []), ...(event.cc ?? [])]
  let mailbox: Mailbox | null = null
  let taggedThread: string | null = null
  for (const address of candidates) {
    const ours = parseOurAddress(address, domain)
    if (!ours) continue
    const { data } = await db.from('email_mailboxes').select(MAILBOX_COLUMNS).eq('local_part', ours.local).maybeSingle()
    if (data) {
      mailbox = data as Mailbox
      taggedThread = ours.threadId
      break
    }
  }
  if (!mailbox) return { stored: false, reason: 'no matching mailbox' }
  const accountId = mailbox.account_id

  // Already stored (webhook retry)?
  const { data: dupe } = await db
    .from('email_messages')
    .select('id')
    .eq('account_id', accountId)
    .eq('direction', 'in')
    .eq('provider_id', event.email_id)
    .maybeSingle()
  if (dupe) return { stored: false, reason: 'duplicate', accountId }

  const email = await getReceivedEmail(event.email_id)
  const fromEmail = extractEmail(email.from) ?? 'unknown@unknown'
  const fromName = extractName(email.from)
  let html = email.html
  const text = (email.text && email.text.trim()) || (html ? htmlToText(html) : '')
  if (html && html.length > MAX_STORED_HTML) html = null

  // Thread.
  let threadId: string | null = null
  if (taggedThread) {
    const { data } = await db.from('email_threads').select('id').eq('id', taggedThread).eq('account_id', accountId).maybeSingle()
    threadId = (data as { id: string } | null)?.id ?? null
  }
  if (!threadId) {
    const refs = referencedIds(email.headers)
    if (refs.length) {
      const { data } = await db
        .from('email_messages')
        .select('thread_id')
        .eq('account_id', accountId)
        .in('message_id', refs)
        .limit(1)
      threadId = (data as { thread_id: string }[] | null)?.[0]?.thread_id ?? null
    }
  }

  const contactId = await findContactByEmail(db, accountId, fromEmail)
  const toList = splitAddresses(email.to)
  const ccList = splitAddresses(email.cc)
  const now = new Date().toISOString()

  type InThread = { id: string; participants: string[]; message_count: number; contact_id: string | null }
  let thread: InThread | null = null
  if (threadId) {
    const { data } = await db
      .from('email_threads')
      .select('id, participants, message_count, contact_id')
      .eq('id', threadId)
      .maybeSingle()
    thread = data as InThread | null
  }
  if (!thread) {
    const { data, error } = await db
      .from('email_threads')
      .insert({
        account_id: accountId,
        contact_id: contactId,
        subject: email.subject || '(no subject)',
        folder: 'inbox',
        participants: [fromEmail],
      })
      .select('id, participants, message_count, contact_id')
      .single()
    if (error || !data) throw new Error(`could not create thread: ${error?.message}`)
    thread = data as InThread
  }
  const threadRow = thread!

  const { data: msg, error: msgError } = await db
    .from('email_messages')
    .insert({
      account_id: accountId,
      thread_id: threadRow.id,
      direction: 'in',
      from_email: fromEmail,
      from_name: fromName,
      to_emails: toList,
      cc_emails: ccList,
      subject: email.subject || '(no subject)',
      body_text: text,
      body_html: html,
      message_id: email.message_id,
      in_reply_to: email.headers['in-reply-to'] || null,
      provider_id: event.email_id,
      status: 'received',
    })
    .select('id')
    .single()
  if (msgError) {
    if (msgError.code === '23505') return { stored: false, reason: 'duplicate', accountId }
    throw new Error(`could not store email: ${msgError.message}`)
  }
  const messageId = (msg as { id: string }).id

  // Attachments into private storage.
  if (email.attachments.length) {
    const files = await listReceivedAttachments(event.email_id).catch(() => [])
    const rows: Record<string, unknown>[] = []
    for (const f of files) {
      if (!f.download_url) continue
      if (typeof f.size === 'number' && f.size > MAX_STORED_ATTACHMENT_BYTES) continue
      try {
        const res = await fetch(f.download_url, { signal: AbortSignal.timeout(30_000) })
        if (!res.ok) continue
        const bytes = Buffer.from(await res.arrayBuffer())
        if (bytes.length > MAX_STORED_ATTACHMENT_BYTES) continue
        const filename = safeFilename(f.filename || 'file')
        const path = `account-${accountId}/email/${messageId}/${randomUUID().slice(0, 8)}-${filename}`
        const { error: upError } = await db.storage
          .from(PRIVATE_FILES_BUCKET)
          .upload(path, bytes, { contentType: f.content_type || 'application/octet-stream', upsert: false })
        if (upError) continue
        rows.push({
          account_id: accountId,
          message_id: messageId,
          filename,
          content_type: f.content_type || 'application/octet-stream',
          size_bytes: bytes.length,
          storage_path: path,
          content_id: f.content_id ? String(f.content_id).replace(/^<|>$/g, '') : null,
          inline: f.content_disposition === 'inline',
        })
      } catch {
        // One bad attachment must not lose the email.
      }
    }
    if (rows.length) await db.from('email_attachments').insert(rows)
  }

  await db
    .from('email_threads')
    .update({
      has_inbound: true,
      unread: true,
      folder: 'inbox',
      contact_id: threadRow.contact_id ?? contactId,
      participants: mergeParticipants(threadRow.participants ?? [], [fromEmail]),
      snippet: snippetOf(text),
      message_count: (threadRow.message_count ?? 0) + 1,
      last_message_at: now,
    })
    .eq('id', threadRow.id)

  return { stored: true, accountId, threadId: threadRow.id }
}
