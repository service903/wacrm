// ============================================================
// E-sign (migration 089). Server only.
//
//   fillAgreement            agreement text with its blanks filled in
//   createQuoteSignature     send a quotation for signing
//   createAgreementSignature send an agreement (from a deal) for signing
//   sendSignatureRequest     WhatsApp the customer the private link
//   loadSignRequest / signPageData   the public page
//   signRequest / declineRequest     the customer's answer
// ============================================================

import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { getAccountAccessState, isBlocked } from '@/lib/auth/account-access'
import { windowOpen } from '@/lib/forms/send-audience'
import { emailDate } from '@/lib/documents/email-text'
import { formatAmount } from '@/lib/invoices/gst'
import { serviceFromItems } from '@/lib/invoices/service-name'
import { QUOTE_TEMPLATE_NAME } from '@/lib/quotations/quote-template'
import { syncLater } from '@/lib/integrations/document-sync'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { afterQuoteAccepted, ensureQuotePdf, isExpired, QUOTE_COLUMNS, type QuotationRow } from '@/lib/quotations/quotes'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import { cleanTemplateValue, normalizeStorePhone } from '@/lib/stores/orders'
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'
import { fillTemplate, type SendPreview } from '@/lib/send-preview/types'

import { istStamp, renderAgreementPdf, stampSignedPdf } from './pdf'

export const SIGN_TOKEN_RE = /^[A-Za-z0-9_-]{22}$/
export const BODY_MAX = 20000
/** A drawn signature, as a PNG, is at most this big. */
export const SIGNATURE_MAX_BYTES = 400 * 1024

export interface SignatureRequest {
  id: string
  account_id: string
  kind: 'quotation' | 'agreement'
  quotation_id: string | null
  deal_id: string | null
  contact_id: string | null
  conversation_id: string | null
  title: string
  body: string | null
  source_path: string
  doc_hash: string
  token: string
  status: 'pending' | 'signed' | 'declined' | 'cancelled'
  sent_at: string | null
  send_error: string | null
  viewed_at: string | null
  signed_at: string | null
  signer_name: string | null
  signed_path: string | null
  decline_reason: string | null
  created_at: string
}

export const SIGN_COLUMNS =
  'id, account_id, kind, quotation_id, deal_id, contact_id, conversation_id, title, body, source_path, doc_hash, token, status, sent_at, send_error, viewed_at, signed_at, signer_name, signed_path, decline_reason, created_at'

// ------------------------------------------------------------
// Agreement text
// ------------------------------------------------------------

/** The blanks an agreement template can use. */
export const AGREEMENT_FIELDS = [
  'customer_name',
  'customer_phone',
  'customer_email',
  'customer_company',
  'service',
  'fee',
  'date',
  'business_name',
] as const
export type AgreementField = (typeof AGREEMENT_FIELDS)[number]

/** Replaces {field} blanks. Unknown blanks are left as typed, so they show up when checking. */
export function fillAgreement(body: string, values: Partial<Record<AgreementField, string>>): string {
  return body.replace(/\{([a-z_]+)\}/g, (all, key: string) => {
    const v = values[key as AgreementField]
    return v !== undefined && v !== null && v !== '' ? v : all
  })
}

export function cleanTemplate(body: Record<string, unknown>): { name: string; body: string } | { error: string } {
  const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 100) : ''
  const text = typeof body.body === 'string' ? body.body.replace(/\r\n/g, '\n').trim() : ''
  if (!name) return { error: 'Give the agreement a name.' }
  if (!text) return { error: 'Write the agreement text.' }
  if (text.length > BODY_MAX) return { error: `The agreement can be up to ${BODY_MAX.toLocaleString('en-IN')} characters.` }
  return { name, body: text }
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

export function newSignToken(): string {
  return randomBytes(16).toString('base64url')
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function siteBaseUrl(): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : '')
  return base ? base.replace(/\/+$/, '') : null
}

export function signPageUrl(token: string): string | null {
  const base = siteBaseUrl()
  return base ? `${base}/sign/${token}` : null
}

/** A drawn signature sent from the page as a PNG data URL. */
export function parseSignaturePng(dataUrl: unknown): Uint8Array | null {
  if (typeof dataUrl !== 'string') return null
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  if (!m) return null
  const bytes = new Uint8Array(Buffer.from(m[1], 'base64'))
  if (bytes.length < 100 || bytes.length > SIGNATURE_MAX_BYTES) return null
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  return png ? bytes : null
}

/** The signer's typed name: 2 to 100 characters with at least two letters. */
export function cleanSignerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const v = raw.replace(/\s+/g, ' ').trim()
  if (v.length < 2 || v.length > 100) return null
  return (v.match(/\p{L}/gu) ?? []).length >= 2 ? v : null
}

/** "Chrome on Android" style summary of a browser's user agent. */
export function deviceSummary(ua: string | null): string | null {
  if (!ua) return null
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iOS/i.test(ua) ? 'iPhone/iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Unknown system'
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  return `${browser} on ${os}`
}

async function businessName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: s } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const inv = s as { trade_name?: string | null; legal_name?: string | null } | null
  if (inv?.trade_name || inv?.legal_name) return (inv.trade_name || inv.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

async function download(db: SupabaseClient, path: string): Promise<Uint8Array> {
  const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).download(path)
  if (error || !data) throw new Error('Could not read the document.')
  return new Uint8Array(await data.arrayBuffer())
}

async function upload(db: SupabaseClient, path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const { error } = await db.storage.from(PRIVATE_FILES_BUCKET).upload(path, bytes, { contentType, cacheControl: '3600', upsert: true })
  if (error) throw new Error(`Could not store the document: ${error.message}`)
}

// ------------------------------------------------------------
// Creating
// ------------------------------------------------------------

/** Sends a quotation for signing. Returns the request id, or why not. */
export async function createQuoteSignature(
  db: SupabaseClient,
  accountId: string,
  quoteId: string,
  userId: string | null,
): Promise<{ id: string } | { error: string }> {
  const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', quoteId).eq('account_id', accountId).maybeSingle()
  const q = data as QuotationRow | null
  if (!q) return { error: 'Quotation not found.' }
  if (q.status !== 'open') return { error: 'Only an open quotation can be signed.' }
  if (isExpired(q)) return { error: 'This quotation has expired. Make a new one.' }
  if (!q.conversation_id && !q.customer_phone) return { error: 'This quotation has no WhatsApp number to send to.' }
  try {
    return { id: (await quoteSignRequest(db, accountId, q, userId)).id }
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Could not create the signing request.' }
  }
}

/**
 * The open signing request of a quotation, made when there is none. The
 * same link is kept while the PDF is the same, so an earlier message with
 * the link still works. Throws when it cannot be made.
 */
export async function quoteSignRequest(
  db: SupabaseClient,
  accountId: string,
  q: QuotationRow,
  userId: string | null,
): Promise<{ id: string; token: string }> {
  const withPdf = await ensureQuotePdf(db, accountId, q)
  const bytes = await download(db, withPdf.pdf_path!)
  const hash = sha256Hex(bytes)
  const now = new Date().toISOString()
  const { data: open } = await db
    .from('signature_requests')
    .select('id, token')
    .eq('quotation_id', q.id)
    .eq('status', 'pending')
    .eq('doc_hash', hash)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const current = open as { id: string; token: string } | null
  if (current) {
    await db.from('signature_requests').update({ contact_id: q.contact_id, conversation_id: q.conversation_id, updated_at: now }).eq('id', current.id)
    return current
  }
  // One open request per quotation: one for an older PDF is replaced.
  await db
    .from('signature_requests')
    .update({ status: 'cancelled', updated_at: now })
    .eq('quotation_id', q.id)
    .eq('status', 'pending')
  // Its own copy of the PDF, so the customer signs exactly what was sent
  // even if the quotation is drawn again (a new logo, for example).
  const id = crypto.randomUUID()
  const path = `account-${accountId}/signatures/${id}/document.pdf`
  await upload(db, path, bytes, 'application/pdf')
  const { data: row, error } = await db
    .from('signature_requests')
    .insert({
      id,
      account_id: accountId,
      kind: 'quotation',
      quotation_id: q.id,
      contact_id: q.contact_id,
      conversation_id: q.conversation_id,
      title: `Quotation ${q.number}`,
      source_path: path,
      doc_hash: hash,
      token: newSignToken(),
      created_by: userId,
    })
    .select('id, token')
    .single()
  if (error || !row) throw new Error('Could not create the signing request. Has migration 089 been run?')
  return row as { id: string; token: string }
}

export async function markSignRequestSent(db: SupabaseClient, id: string): Promise<void> {
  const now = new Date().toISOString()
  await db.from('signature_requests').update({ sent_at: now, send_error: null, updated_at: now }).eq('id', id)
}

export const NEEDS_TEMPLATE =
  'The chat has been quiet for more than 24 hours, so WhatsApp needs an approved template. Set it up in Settings > Deals > Agreements and e-sign.'

/** True when the customer wrote in the last 24 hours, so free messages are allowed. */
export async function chatWindowOpen(db: SupabaseClient, conversationId: string | null): Promise<boolean> {
  if (!conversationId) return false
  const { data } = await db.from('conversations').select('last_inbound_at').eq('id', conversationId).maybeSingle()
  return windowOpen((data as { last_inbound_at?: string | null } | null)?.last_inbound_at)
}

/** True when a signing template is chosen in Settings > Deals. */
export async function signTemplateChosen(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('esign_settings').select('template_name').eq('account_id', accountId).maybeSingle()
  return Boolean((data as { template_name?: string | null } | null)?.template_name)
}

/** The quotation template, when Meta has approved it. */
async function approvedQuoteTemplate(db: SupabaseClient, accountId: string) {
  const { data } = await db
    .from('message_templates')
    .select('body_text, language, buttons')
    .eq('account_id', accountId)
    .eq('name', QUOTE_TEMPLATE_NAME)
    .eq('status', 'APPROVED')
    .limit(1)
    .maybeSingle()
  return data as { body_text: string; language: string | null; buttons: unknown } | null
}

/** True when a quiet chat can get a quotation to sign. */
export async function quietQuoteReady(db: SupabaseClient, accountId: string): Promise<boolean> {
  return Boolean(await approvedQuoteTemplate(db, accountId)) || signTemplateChosen(db, accountId)
}

/** The quotation template and its blanks filled, or null to use the general signing template. */
async function quoteTemplateFor(db: SupabaseClient, accountId: string, quotationId: string | null, name: string | null, business: string) {
  if (!quotationId) return null
  const template = await approvedQuoteTemplate(db, accountId)
  if (!template) return null
  const { data } = await db.from('quotations').select('number, total, valid_until, items').eq('id', quotationId).eq('account_id', accountId).maybeSingle()
  const q = data as { number: string; total: number; valid_until: string; items: unknown } | null
  if (!q) return null
  const body = [
    firstName(name),
    business || 'Our team',
    q.number,
    serviceFromItems(q.items) ?? 'our services',
    `Rs. ${formatAmount(q.total)}`,
    emailDate(q.valid_until),
  ].map((v) => cleanTemplateValue(v))
  return { template, body }
}

/** Makes the agreement PDF and the request. Returns the request id, or why not. */
export async function createAgreementSignature(
  db: SupabaseClient,
  accountId: string,
  input: { dealId: string; title: string; body: string; userId: string | null },
): Promise<{ id: string } | { error: string }> {
  const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 150)
  const body = input.body.replace(/\r\n/g, '\n').trim()
  if (!title) return { error: 'Give the agreement a title.' }
  if (!body) return { error: 'The agreement is empty.' }
  if (body.length > BODY_MAX) return { error: 'The agreement is too long.' }
  if (/\{[a-z_]+\}/.test(body)) return { error: 'Some blanks are not filled in yet, like {fee}. Fill them in before sending.' }
  const { data: deal } = await db
    .from('deals')
    .select('id, contact_id, conversation_id, contact:contacts(phone)')
    .eq('id', input.dealId)
    .eq('account_id', accountId)
    .maybeSingle()
  const d = deal as { id: string; contact_id: string | null; conversation_id: string | null; contact: { phone: string | null } | null } | null
  if (!d) return { error: 'Deal not found.' }
  if (!d.contact_id || (!d.conversation_id && !d.contact?.phone)) return { error: "The deal's contact has no WhatsApp number." }

  const id = crypto.randomUUID()
  const pdf = await renderAgreementPdf({
    business: await businessName(db, accountId),
    title,
    body,
    date: new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' }),
  })
  const path = `account-${accountId}/signatures/${id}/document.pdf`
  await upload(db, path, pdf, 'application/pdf')
  const { error } = await db.from('signature_requests').insert({
    id,
    account_id: accountId,
    kind: 'agreement',
    deal_id: d.id,
    contact_id: d.contact_id,
    conversation_id: d.conversation_id,
    title,
    body,
    source_path: path,
    doc_hash: sha256Hex(pdf),
    token: newSignToken(),
    created_by: input.userId,
  })
  if (error) return { error: 'Could not create the signing request. Has migration 089 been run?' }
  return { id }
}

// ------------------------------------------------------------
// Sending
// ------------------------------------------------------------

function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there'
}

export function signRequestText(name: string | null, business: string, title: string, link: string): string {
  return [
    `Hi ${firstName(name)}, ${business || 'we'} sent you *${title}* to review and sign.`,
    '',
    `Please open it here, read it, and sign with your finger: ${link}`,
    '',
    'Reply here if you have any questions.',
  ].join('\n')
}

export type SignaturePreviewInput =
  | { kind: 'quotation'; quotationId: string }
  | { kind: 'agreement'; dealId: string; title: string; body: string }
  | { kind: 'resend'; requestId: string }

/**
 * The "Check before sending" preview of a signing request: the WhatsApp
 * message with the same wording as sendSignatureRequest (the private link
 * is made when it is sent). Sends nothing. Throws with the reason when it
 * cannot be sent.
 */
export async function previewSignature(db: SupabaseClient, accountId: string, input: SignaturePreviewInput): Promise<SendPreview> {
  let contactId: string | null = null
  let title = ''
  let typedName: string | null = null
  let typedPhone: string | null = null
  let fileUrl: string | undefined
  if (input.kind === 'quotation') {
    const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', input.quotationId).eq('account_id', accountId).maybeSingle()
    const q = data as QuotationRow | null
    if (!q) throw new Error('Quotation not found.')
    if (q.status !== 'open') throw new Error('Only an open quotation can be signed.')
    if (isExpired(q)) throw new Error('This quotation has expired. Make a new one.')
    contactId = q.contact_id
    typedName = q.customer_name || null
    typedPhone = q.customer_phone
    title = `Quotation ${q.number}`
    if (q.pdf_path) fileUrl = privateFileUrl(q.pdf_path)
  } else if (input.kind === 'agreement') {
    title = input.title.replace(/\s+/g, ' ').trim().slice(0, 150)
    if (!title) throw new Error('Give the agreement a title.')
    if (/\{[a-z_]+\}/.test(input.body)) throw new Error('Some blanks are not filled in yet, like {fee}. Fill them in before sending.')
    const { data } = await db.from('deals').select('contact_id').eq('id', input.dealId).eq('account_id', accountId).maybeSingle()
    if (!data) throw new Error('Deal not found.')
    contactId = (data as { contact_id: string | null }).contact_id
  } else {
    const { data } = await db.from('signature_requests').select('contact_id, title, status').eq('id', input.requestId).eq('account_id', accountId).maybeSingle()
    const r = data as { contact_id: string | null; title: string; status: string } | null
    if (!r) throw new Error('Not found.')
    if (r.status !== 'pending') throw new Error('This request is no longer open.')
    contactId = r.contact_id
    title = r.title
  }
  const { data: c } = contactId
    ? await db.from('contacts').select('name, phone, whatsapp_phone').eq('id', contactId).eq('account_id', accountId).maybeSingle()
    : { data: null }
  const contact = c as { name: string | null; phone: string | null; whatsapp_phone: string | null } | null
  const name = contact?.name ?? typedName
  const phone = contact?.whatsapp_phone || contact?.phone || typedPhone
  if (!phone) throw new Error('The customer has no WhatsApp number.')
  const business = await businessName(db, accountId)
  const link = '(private signing link)'
  const { data: st } = await db.from('esign_settings').select('template_name, template_language').eq('account_id', accountId).maybeSingle()
  const settings = st as { template_name: string | null; template_language: string | null } | null
  const notes = ['The customer opens the document from the link, reads it and signs there.']
  let part: SendPreview['parts'][number]
  // Same choice as sendSignatureRequest.
  const quote = input.kind === 'quotation' ? await quoteTemplateFor(db, accountId, input.quotationId, name, business) : null
  if (quote) {
    const buttons = Array.isArray(quote.template.buttons) ? (quote.template.buttons as { text?: string }[]) : []
    part = {
      channel: 'whatsapp',
      kind: 'template',
      text: fillTemplate(quote.template.body_text, quote.body),
      buttons: buttons.map((b) => b?.text ?? '').filter(Boolean),
    }
  } else if (settings?.template_name) {
    let tq = db.from('message_templates').select('body_text, buttons').eq('account_id', accountId).eq('name', settings.template_name).eq('status', 'APPROVED')
    if (settings.template_language) tq = tq.eq('language', settings.template_language)
    const { data: tpl } = await tq.limit(1).maybeSingle()
    if (!tpl) throw new Error(`The template "${settings.template_name}" is not approved yet.`)
    const t = tpl as { body_text: string; buttons: unknown }
    const buttons = Array.isArray(t.buttons) ? (t.buttons as { text?: string }[]) : []
    part = {
      channel: 'whatsapp',
      kind: 'template',
      text: fillTemplate(t.body_text, [firstName(name), business, title]),
      buttons: buttons.map((b) => b?.text ?? '').filter(Boolean),
    }
  } else {
    part = { channel: 'whatsapp', kind: 'text', text: signRequestText(name, business, title, link) }
    notes.push('No template is chosen, so this only reaches the customer if they wrote to you in the last 24 hours.')
  }
  if (fileUrl) part = { ...part, fileName: `${title}.pdf`, fileUrl }
  return { title, recipient: { name, whatsapp: phone, email: null }, parts: [part], notes }
}

/** WhatsApps the link. Null when sent, else why not. Never throws. */
export async function sendSignatureRequest(db: SupabaseClient, requestId: string, senderId: string | null = null): Promise<string | null> {
  const now = new Date().toISOString()
  try {
    const { data } = await db.from('signature_requests').select(SIGN_COLUMNS).eq('id', requestId).maybeSingle()
    const req = data as SignatureRequest | null
    if (!req) return 'Not found.'
    if (req.status !== 'pending') return 'This request is no longer open.'
    if (isBlocked(await getAccountAccessState(db, req.account_id))) return 'The CRM account is paused.'
    const link = signPageUrl(req.token)
    if (!link) return 'The CRM web address is not set, so a signing link cannot be made.'
    const { data: c } = req.contact_id ? await db.from('contacts').select('name, phone').eq('id', req.contact_id).maybeSingle() : { data: null }
    const contact = c as { name: string | null; phone: string | null } | null
    let conversationId = req.conversation_id
    if (!conversationId) {
      const e164 = normalizeStorePhone(contact?.phone ?? '', '91')
      if (!e164) return 'The customer has no WhatsApp number.'
      conversationId = (await resolveConversationByPhone(db, req.account_id, e164, contact?.name ?? null)).conversationId
      await db.from('signature_requests').update({ conversation_id: conversationId }).eq('id', req.id)
    }
    const business = await businessName(db, req.account_id)
    const { data: st } = await db.from('esign_settings').select('template_name, template_language').eq('account_id', req.account_id).maybeSingle()
    const settings = st as { template_name: string | null; template_language: string | null } | null

    const quote = req.kind === 'quotation' ? await quoteTemplateFor(db, req.account_id, req.quotation_id, contact?.name ?? null, business) : null

    if (quote) {
      const buttons = Array.isArray(quote.template.buttons) ? (quote.template.buttons as { type?: string; url?: string }[]) : []
      const buttonParams: Record<number, string> = {}
      buttons.forEach((b, i) => {
        if (String(b.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(b.url ?? '')) buttonParams[i] = req.token
      })
      await sendMessageToConversation(db, req.account_id, {
        conversationId,
        messageType: 'template',
        templateName: QUOTE_TEMPLATE_NAME,
        templateLanguage: quote.template.language || 'en',
        templateParams: quote.body,
        templateMessageParams: { body: quote.body, ...(Object.keys(buttonParams).length ? { buttonParams } : {}) },
        senderId,
      })
    } else if (settings?.template_name) {
      let tq = db
        .from('message_templates')
        .select('body_text, language, buttons')
        .eq('account_id', req.account_id)
        .eq('name', settings.template_name)
        .eq('status', 'APPROVED')
      if (settings.template_language) tq = tq.eq('language', settings.template_language)
      const { data: tpl } = await tq.limit(1).maybeSingle()
      if (!tpl) throw new Error(`The template "${settings.template_name}" is not approved yet.`)
      const template = tpl as { body_text: string; language: string | null; buttons: unknown }
      let count = 0
      for (const m of template.body_text.matchAll(/\{\{(\d+)\}\}/g)) count = Math.max(count, Number(m[1]))
      const order = [firstName(contact?.name), business, req.title]
      const body = Array.from({ length: count }, (_, i) => cleanTemplateValue(order[i] ?? business))
      const buttons = Array.isArray(template.buttons) ? (template.buttons as { type?: string; url?: string }[]) : []
      const buttonParams: Record<number, string> = {}
      buttons.forEach((b, i) => {
        if (String(b.type).toUpperCase() === 'URL' && /\{\{1\}\}/.test(b.url ?? '')) buttonParams[i] = req.token
      })
      await sendMessageToConversation(db, req.account_id, {
        conversationId,
        messageType: 'template',
        templateName: settings.template_name,
        templateLanguage: settings.template_language || template.language || 'en',
        templateParams: body,
        templateMessageParams: { body, ...(Object.keys(buttonParams).length ? { buttonParams } : {}) },
        senderId,
      })
    } else {
      await sendMessageToConversation(db, req.account_id, {
        conversationId,
        messageType: 'text',
        contentText: signRequestText(contact?.name ?? null, business, req.title, link),
        senderId,
      })
    }
    await db.from('signature_requests').update({ sent_at: now, send_error: null, updated_at: now }).eq('id', req.id)
    return null
  } catch (err) {
    let message = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    if (/24|window|re-engage|131047/i.test(message)) {
      message = NEEDS_TEMPLATE
    }
    await db.from('signature_requests').update({ send_error: message, updated_at: now }).eq('id', requestId)
    return message
  }
}

// ------------------------------------------------------------
// The public page
// ------------------------------------------------------------

export async function loadSignRequest(db: SupabaseClient, token: string): Promise<SignatureRequest | null> {
  if (!SIGN_TOKEN_RE.test(token)) return null
  const { data } = await db.from('signature_requests').select(SIGN_COLUMNS).eq('token', token).maybeSingle()
  const req = data as SignatureRequest | null
  if (!req || req.status === 'cancelled') return null
  if (isBlocked(await getAccountAccessState(db, req.account_id))) return null
  return req
}

export interface SignPageData {
  business: string
  title: string
  kind: 'quotation' | 'agreement'
  status: 'pending' | 'signed' | 'declined'
  customerName: string | null
  body: string | null
  quote: {
    number: string
    date: string
    validUntil: string
    expired: boolean
    lines: { name: string; quantity: number; total: string }[]
    taxable: string
    tax: string
    total: string
    notes: string
  } | null
  signedAt: string | null
  signerName: string | null
  /** The signed copy in the chat: sent, waiting for the customer to write, or none (no chat). */
  copy: 'sent' | 'waiting' | 'none'
}

export async function signPageData(db: SupabaseClient, req: SignatureRequest): Promise<SignPageData> {
  if (!req.viewed_at && req.status === 'pending') {
    await db.from('signature_requests').update({ viewed_at: new Date().toISOString() }).eq('id', req.id)
  }
  const { data: c } = req.contact_id ? await db.from('contacts').select('name').eq('id', req.contact_id).maybeSingle() : { data: null }
  let quote: SignPageData['quote'] = null
  if (req.kind === 'quotation' && req.quotation_id) {
    const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', req.quotation_id).maybeSingle()
    const q = data as QuotationRow | null
    if (q) {
      const fmt = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      quote = {
        number: q.number,
        date: fmt(q.quote_date),
        validUntil: fmt(q.valid_until),
        expired: isExpired(q),
        lines: (q.items ?? []).map((l) => ({ name: l.name, quantity: l.quantity, total: `₹${formatAmount(l.total)}` })),
        taxable: `₹${formatAmount(q.taxable)}`,
        tax: `₹${formatAmount(q.cgst + q.sgst + q.igst)}`,
        total: `₹${formatAmount(q.total)}`,
        notes: q.notes,
      }
    }
  }
  let copy: SignPageData['copy'] = 'none'
  if (req.status === 'signed' && req.conversation_id) {
    // Read on its own: the column is new in migration 115.
    const { data, error } = await db.from('signature_requests').select('copy_sent_at').eq('id', req.id).maybeSingle()
    copy = error || (data as { copy_sent_at?: string | null } | null)?.copy_sent_at ? 'sent' : 'waiting'
  }
  return {
    copy,
    business: await businessName(db, req.account_id),
    title: req.title,
    kind: req.kind,
    status: req.status === 'cancelled' ? 'declined' : req.status,
    customerName: (c as { name?: string | null } | null)?.name?.trim().split(/\s+/)[0] ?? null,
    body: req.kind === 'agreement' ? req.body : null,
    quote,
    signedAt: req.signed_at ? istStamp(req.signed_at) : null,
    signerName: req.signer_name,
  }
}

// ------------------------------------------------------------
// Signing
// ------------------------------------------------------------

async function notifyTeam(db: SupabaseClient, req: SignatureRequest, title: string, body: string): Promise<void> {
  try {
    const { data: profiles } = await db.from('profiles').select('user_id').eq('account_id', req.account_id)
    const userIds = ((profiles ?? []) as { user_id: string }[]).map((p) => p.user_id)
    if (userIds.length) {
      await db.from('notifications').insert(
        userIds.map((u) => ({
          account_id: req.account_id,
          user_id: u,
          type: 'document_signed',
          deal_id: req.deal_id,
          quotation_id: req.quotation_id,
          contact_id: req.contact_id,
          title: title.slice(0, 250),
          body: body.slice(0, 500),
        })),
      )
    }
    const url = req.quotation_id ? '/quotations' : req.deal_id ? `/pipelines?deal=${req.deal_id}` : '/notifications'
    await sendPushToAccount(db, { accountId: req.account_id, payload: { title, body, url, conversationId: '' } })
  } catch (err) {
    console.error('[esign] team alert failed:', err)
  }
}

/** The customer signs. Returns null when done, else a message for them. */
export async function signRequest(
  db: SupabaseClient,
  req: SignatureRequest,
  input: { name: string; signature: Uint8Array; ip: string | null; userAgent: string | null },
): Promise<string | null> {
  if (req.status !== 'pending') return req.status === 'signed' ? null : 'This document can no longer be signed.'
  let quote: QuotationRow | null = null
  if (req.kind === 'quotation') {
    const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', req.quotation_id!).maybeSingle()
    quote = data as QuotationRow | null
    // Accepted: paid before signing. The signature is still wanted.
    if (!quote || (quote.status !== 'open' && quote.status !== 'accepted')) return 'This quotation is no longer open. Please contact us.'
    if (isExpired(quote)) return 'This quotation has expired. Please ask us for a new one.'
  }

  const original = await download(db, req.source_path)
  // The document must be exactly the one that was sent.
  if (sha256Hex(original) !== req.doc_hash) return 'This document was changed after it was sent. Please ask us for a new link.'

  const signedAt = new Date().toISOString()
  // Claim first, so a double tap never signs twice.
  const { data: claimed } = await db
    .from('signature_requests')
    .update({ status: 'signed', signed_at: signedAt, signer_name: input.name, signer_ip: input.ip?.slice(0, 64) ?? null, signer_agent: input.userAgent?.slice(0, 300) ?? null, updated_at: signedAt })
    .eq('id', req.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (!claimed) return null

  const business = await businessName(db, req.account_id)
  const { data: c } = req.contact_id ? await db.from('contacts').select('phone').eq('id', req.contact_id).maybeSingle() : { data: null }
  const base = `account-${req.account_id}/signatures/${req.id}`
  try {
    const signed = await stampSignedPdf(original, input.signature, {
      requestId: req.id,
      title: req.title,
      business,
      signerName: input.name,
      signedAt,
      ip: input.ip,
      device: deviceSummary(input.userAgent),
      docHash: req.doc_hash,
      phone: (c as { phone?: string | null } | null)?.phone ?? null,
      onDocument: req.kind === 'quotation',
    })
    await upload(db, `${base}/signature.png`, input.signature, 'image/png')
    await upload(db, `${base}/signed.pdf`, signed, 'application/pdf')
    await db.from('signature_requests').update({ signature_path: `${base}/signature.png`, signed_path: `${base}/signed.pdf` }).eq('id', req.id)
  } catch (err) {
    console.error('[esign] making the signed copy failed:', err)
  }

  if (quote) {
    const now = new Date().toISOString()
    const { data: accepted } = await db
      .from('quotations')
      .update({ status: 'accepted', accepted_at: now, updated_at: now })
      .eq('id', quote.id)
      .eq('status', 'open')
      .select('id')
    if (accepted?.length) syncLater(db, req.account_id, { quoteId: quote.id })
  }
  // After a quiet day WhatsApp takes no free messages: the copy (and the
  // payment request) then go when the customer next writes.
  const open = await chatWindowOpen(db, req.conversation_id)
  if (open) await deliverSignedCopies(db, req.account_id, req.conversation_id!)
  await notifyTeam(
    db,
    req,
    `${input.name} signed ${req.title}`,
    `Signed on ${istStamp(signedAt)}. The signed PDF is saved.${req.conversation_id && !open ? ' The copy goes to the chat when the customer next writes.' : ''}`,
  )
  return null
}

/**
 * Sends signed copies that have not reached this chat yet, then the usual
 * next step of an accepted quotation. Called right after signing and when
 * the customer writes. Never throws.
 */
export async function deliverSignedCopies(db: SupabaseClient, accountId: string, conversationId: string): Promise<void> {
  try {
    const { data, error } = await db
      .from('signature_requests')
      .select('id, title, quotation_id, signed_path')
      .eq('account_id', accountId)
      .eq('conversation_id', conversationId)
      .eq('status', 'signed')
      .is('copy_sent_at', null)
      .not('signed_path', 'is', null)
      .limit(5)
    if (error) {
      console.error('[esign] reading waiting copies failed (run migration 115):', error.message)
      return
    }
    for (const r of (data ?? []) as { id: string; title: string; quotation_id: string | null; signed_path: string }[]) {
      // Claim first, so two messages at once never send it twice.
      const { data: claimed } = await db
        .from('signature_requests')
        .update({ copy_sent_at: new Date().toISOString() })
        .eq('id', r.id)
        .is('copy_sent_at', null)
        .select('id')
        .maybeSingle()
      if (!claimed) continue
      try {
        const { data: link } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(r.signed_path, 3600)
        if (!link?.signedUrl) throw new Error('Could not make a link to the signed copy.')
        const doc = await sendMessageToConversation(db, accountId, {
          conversationId,
          messageType: 'document',
          mediaUrl: link.signedUrl,
          filename: `${r.title.replace(/[^\p{L}\p{N} _-]+/gu, '-')} (signed).pdf`,
          contentText: `Thank you for signing ${r.title}. Here is your signed copy.`,
        })
        await db.from('messages').update({ media_url: privateFileUrl(r.signed_path) }).eq('id', doc.messageId)
      } catch (err) {
        console.warn('[esign] sending the signed copy failed:', err instanceof Error ? err.message : err)
        await db.from('signature_requests').update({ copy_sent_at: null }).eq('id', r.id)
        continue
      }
      if (!r.quotation_id) continue
      const { data: qd } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', r.quotation_id).maybeSingle()
      const q = qd as QuotationRow | null
      // The team may have made the invoice in the meantime.
      if (q?.status === 'accepted' && !q.invoice_id) {
        await afterQuoteAccepted(db, accountId, q, conversationId).catch((err) => console.error('[esign] after accept failed:', err))
      }
    }
  } catch (err) {
    console.error('[esign] signed copies failed:', err)
  }
}

export async function declineRequest(db: SupabaseClient, req: SignatureRequest, reason: string | null): Promise<void> {
  if (req.status !== 'pending') return
  const now = new Date().toISOString()
  const { data } = await db
    .from('signature_requests')
    .update({ status: 'declined', decline_reason: reason?.trim().slice(0, 300) || null, updated_at: now })
    .eq('id', req.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle()
  if (!data) return
  await notifyTeam(db, req, `${req.title} was declined`, reason?.trim() ? `Reason: ${reason.trim().slice(0, 300)}` : 'No reason was given.')
}
