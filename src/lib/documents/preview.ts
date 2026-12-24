// Builds the "Check before sending" preview for an invoice, a quotation
// or a payment reminder: who gets it, on which channel, and the exact
// WhatsApp and email text, using the same wording as the real send.
// Sends nothing. It may make the PDF (so staff can open it) and the pay
// page link, both of which the real send would make anyway.

import type { SupabaseClient } from '@supabase/supabase-js'
import { hasWhatsApp } from '@/lib/compliance/reminders'
import { prepareDocumentEmail } from '@/lib/documents/deliver'
import { formatAmount } from '@/lib/invoices/gst'
import { ensurePdf, INVOICE_COLUMNS, invoiceCaption, payButtonText, type InvoiceRow } from '@/lib/invoices/issue'
import {
  businessName,
  formatDay,
  loadReminderInvoice,
  loadReminderSettings,
  PAY_BUTTON_TEXT,
  reminderText,
  reminderValues,
  variableCount,
  type TemplateRow,
} from '@/lib/invoices/reminders'
import { chatWindowOpen, NEEDS_TEMPLATE, previewSignature, signTemplateChosen } from '@/lib/esign/esign'
import {
  ensureQuotePdf,
  isExpired,
  QUOTE_COLUMNS,
  quoteButtons,
  quotePaymentBlock,
  quotePaymentText,
  quoteSigningOn,
  quoteSignText,
  SIGN_BUTTON_TEXT,
  type QuotationRow,
} from '@/lib/quotations/quotes'
import { privateFileUrl } from '@/lib/storage/private-files'
import { fillTemplate, type PreviewPart, type SendPreview } from '@/lib/send-preview/types'
import type { EmailDocKind } from './email-text'

export type PreviewKind = 'invoice' | 'quotation' | 'reminder'

export class PreviewError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

interface Target {
  name: string | null
  whatsapp: string | null
}

/** The WhatsApp number a send would go to: the chat's contact, else the number typed on the document. */
async function whatsappTarget(
  db: SupabaseClient,
  accountId: string,
  doc: { conversation_id: string | null; contact_id: string | null; customer_phone: string | null; customer_name: string | null },
  conversationId?: string | null,
): Promise<Target> {
  const chat = conversationId || doc.conversation_id
  let contactId = doc.contact_id
  if (chat) {
    const { data } = await db.from('conversations').select('contact_id').eq('id', chat).eq('account_id', accountId).maybeSingle()
    contactId = (data as { contact_id?: string | null } | null)?.contact_id ?? contactId
  }
  let phone: string | null = chat ? null : doc.customer_phone
  let name: string | null = doc.customer_name || null
  if (contactId) {
    const { data } = await db
      .from('contacts')
      .select('name, phone, whatsapp_phone')
      .eq('id', contactId)
      .eq('account_id', accountId)
      .maybeSingle()
    const c = data as { name?: string | null; phone?: string | null; whatsapp_phone?: string | null } | null
    phone = phone || c?.whatsapp_phone || c?.phone || null
    name = name || c?.name || null
  }
  return { name, whatsapp: phone || doc.customer_phone || null }
}

/** The contact's WhatsApp chat, for a quotation that is not linked to one yet. */
async function chatOfContact(db: SupabaseClient, accountId: string, contactId: string | null): Promise<string | null> {
  if (!contactId) return null
  const { data } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('last_inbound_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle()
  return (data as { id?: string } | null)?.id ?? null
}

async function emailPart(
  db: SupabaseClient,
  accountId: string,
  kind: EmailDocKind,
  id: string,
  notes: string[],
  extra: { to?: string | null; force?: boolean } = {},
): Promise<{ part: PreviewPart | null; to: string | null }> {
  const prepared = await prepareDocumentEmail(db, accountId, { kind, id, ...extra, preview: true })
  if ('skip' in prepared) {
    const why = prepared.skip.detail
    if (why === 'no_email') notes.push('The customer has no email address, so no email goes.')
    else if (why === 'off') notes.push('Email copies of this document are off in Settings > Invoices.')
    else if (why === 'not_setup') notes.push('Email is not set up, so no email goes.')
    else if (why) notes.push(`Email: ${why}`)
    return { part: null, to: null }
  }
  return {
    part: { channel: 'email', kind: 'text', subject: prepared.mail.subject, text: prepared.mail.text },
    to: prepared.to,
  }
}

const fileName = (number: string) => `${number.replace(/\//g, '-')}.pdf`

export async function previewDocumentSend(
  db: SupabaseClient,
  accountId: string,
  kind: PreviewKind,
  id: string,
  opts: { conversationId?: string | null; emailOnly?: boolean; emailNow?: { to: string | null } } = {},
): Promise<SendPreview> {
  const notes: string[] = []
  const parts: PreviewPart[] = []
  // emailNow: the "Email now" button after a send: only the email goes.
  const linked = opts.emailNow ? false : await hasWhatsApp(db, accountId)
  if (!linked && !opts.emailNow) notes.push('WhatsApp is not connected, so nothing goes on WhatsApp.')
  else if (opts.emailOnly) notes.push('There is no WhatsApp chat for this customer, so it goes by email only.')
  const connected = linked && !opts.emailOnly
  const emailArgs = opts.emailNow ? { to: opts.emailNow.to, force: true } : {}

  if (kind === 'quotation') {
    const { data } = await db.from('quotations').select(QUOTE_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new PreviewError('Quotation not found.', 404)
    let q = data as unknown as QuotationRow
    if (q.status !== 'open') throw new PreviewError('Only an open quotation can be sent.')
    if (isExpired(q)) throw new PreviewError('This quotation has expired. Make a new one.')
    const target = await whatsappTarget(db, accountId, q, opts.conversationId)
    let payment: SendPreview['payment']
    if (connected) {
      if (!target.whatsapp) notes.push('There is no WhatsApp number, so nothing goes on WhatsApp.')
      else {
        q = await ensureQuotePdf(db, accountId, q)
        const buttons = quoteButtons(q)
        const signing = await quoteSigningOn(db, accountId)
        const chat = opts.conversationId || q.conversation_id || (await chatOfContact(db, accountId, q.contact_id))
        const reason = await quotePaymentBlock(db, accountId, q, chat)
        payment = reason ? { reason } : { part: { channel: 'whatsapp', kind: 'buttons', text: quotePaymentText(q), buttons: ['Review and pay'] } }
        if (signing && !(await chatWindowOpen(db, chat))) {
          // Same choice as sendQuotation: a quiet chat needs the signing template.
          if (await signTemplateChosen(db, accountId)) {
            const sign = await previewSignature(db, accountId, { kind: 'quotation', quotationId: q.id })
            parts.push(...sign.parts)
            notes.push(...sign.notes)
          } else notes.push(`Nothing goes on WhatsApp. ${NEEDS_TEMPLATE}`)
        } else {
          parts.push({
            channel: 'whatsapp',
            kind: 'document',
            text: `Quotation ${q.number}`,
            fileName: fileName(q.number),
            fileUrl: q.pdf_path ? privateFileUrl(q.pdf_path) : undefined,
          })
          parts.push(
            signing
              ? { channel: 'whatsapp', kind: 'buttons', text: quoteSignText(q), buttons: [SIGN_BUTTON_TEXT] }
              : { channel: 'whatsapp', kind: 'buttons', text: buttons.body, buttons: buttons.buttons.map((b) => b.title) },
          )
        }
      }
    }
    const email = await emailPart(db, accountId, 'quotation', q.id, notes, emailArgs)
    if (email.part) parts.push(email.part)
    return { title: `Quotation ${q.number}`, recipient: { ...target, email: email.to }, parts, notes, ...(payment ? { payment } : {}) }
  }

  if (kind === 'invoice') {
    const { data } = await db.from('invoices').select(INVOICE_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new PreviewError('Invoice not found.', 404)
    let inv = data as unknown as InvoiceRow
    if (inv.status === 'cancelled') throw new PreviewError('A cancelled invoice is not sent.')
    const target = await whatsappTarget(db, accountId, inv, opts.conversationId)
    if (connected) {
      if (!target.whatsapp) notes.push('There is no WhatsApp number, so nothing goes on WhatsApp.')
      else {
        inv = await ensurePdf(db, accountId, inv)
        parts.push({
          channel: 'whatsapp',
          kind: 'document',
          text: invoiceCaption(inv),
          fileName: fileName(inv.number),
          fileUrl: inv.pdf_path ? privateFileUrl(inv.pdf_path) : undefined,
        })
        if (inv.status === 'unpaid') {
          parts.push({ channel: 'whatsapp', kind: 'buttons', text: payButtonText(inv), buttons: [PAY_BUTTON_TEXT] })
        }
      }
    }
    const email = await emailPart(db, accountId, 'invoice', inv.id, notes, emailArgs)
    if (email.part) parts.push(email.part)
    return { title: `Invoice ${inv.number}`, recipient: { ...target, email: email.to }, parts, notes }
  }

  // Payment reminder
  const inv = await loadReminderInvoice(db, accountId, id)
  if (!inv) throw new PreviewError('Invoice not found.', 404)
  if (inv.status !== 'unpaid') throw new PreviewError('Only an unpaid invoice can be chased.')
  const target = await whatsappTarget(db, accountId, inv)
  if (connected) {
    if (!target.whatsapp) notes.push('There is no WhatsApp number, so nothing goes on WhatsApp.')
    else {
      const settings = await loadReminderSettings(db, accountId)
      const business = await businessName(db, accountId)
      const name = target.name || inv.customer_name || ''
      const values = {
        name: name.split(' ')[0] || name,
        number: inv.number,
        amount: formatAmount(inv.total),
        due: formatDay(inv.due_date ?? inv.invoice_date),
        business,
      }
      if (settings.template_name) {
        let tq = db
          .from('message_templates')
          .select('body_text, header_type, header_content, language, buttons')
          .eq('account_id', accountId)
          .eq('name', settings.template_name)
          .eq('status', 'APPROVED')
        if (settings.template_language) tq = tq.eq('language', settings.template_language)
        const { data: tpl } = await tq.limit(1).maybeSingle()
        if (!tpl) throw new PreviewError(`The template "${settings.template_name}" is not approved yet.`)
        const t = tpl as Omit<TemplateRow, 'buttons'> & { buttons?: { text?: string }[] | null }
        parts.push({
          channel: 'whatsapp',
          kind: 'template',
          header: t.header_type === 'text' ? fillTemplate(t.header_content, [business]) : undefined,
          text: fillTemplate(t.body_text, reminderValues(variableCount(t.body_text), values)),
          buttons: (t.buttons ?? []).map((b) => b?.text ?? '').filter(Boolean),
        })
      } else {
        parts.push({ channel: 'whatsapp', kind: 'buttons', text: reminderText({ ...values, link: null }), buttons: [PAY_BUTTON_TEXT] })
        notes.push('No reminder template is chosen, so this only reaches the customer if they wrote to you in the last 24 hours.')
      }
    }
  }
  const email = await emailPart(db, accountId, 'reminder', inv.id, notes, emailArgs)
  if (email.part) parts.push(email.part)
  return { title: `Payment reminder for ${inv.number}`, recipient: { ...target, email: email.to }, parts, notes }
}
