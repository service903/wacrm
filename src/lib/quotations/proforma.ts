// Sending a proforma invoice (migration 127). WhatsApp takes a file only
// within 24 hours of the customer's last message; then the PDF goes with
// a "Review and pay" request when payments are set up. Paying it makes the
// tax invoice the same way paying a quotation does. Email goes as well
// when quotation emails are on.

import type { SupabaseClient } from '@supabase/supabase-js'

import { hasWhatsApp } from '@/lib/compliance/reminders'
import { cleanEmail, emailDocTypes, recipient } from '@/lib/documents/deliver'
import { documentEmail } from '@/lib/documents/email-text'
import { mailDomain } from '@/lib/email/mailbox'
import { emailConfigured } from '@/lib/email/resend'
import { sendThreadEmail } from '@/lib/email/store'
import { chatWindowOpen } from '@/lib/esign/esign'
import { formatAmount } from '@/lib/invoices/gst'
import { InvoiceError, loadInvoiceSettings } from '@/lib/invoices/issue'
import type { PreviewPart, SendPreview } from '@/lib/send-preview/types'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import {
  assignProforma,
  ensureProformaPdf,
  proformaBlock,
  quotePaymentBlock,
  requestQuotePayment,
  type QuotationRow,
} from './quotes'

export const proformaCaption = (q: Pick<QuotationRow, 'proforma_number' | 'total'>) =>
  `Proforma invoice ${q.proforma_number} for ₹${formatAmount(q.total)}.`

export const proformaPayText = (q: Pick<QuotationRow, 'proforma_number' | 'total'>) =>
  `Payment for proforma invoice *${q.proforma_number}*.\nTotal ₹${formatAmount(q.total)}. Tap the button below to pay by UPI.`

/** Everything a send would do, worked out once for both the preview and the send. */
async function plan(db: SupabaseClient, accountId: string, quote: QuotationRow) {
  const blocked = proformaBlock(quote)
  if (blocked) throw new InvoiceError(blocked)
  const q = await assignProforma(db, accountId, quote)
  const notes: string[] = []

  let chat: string | null = q.conversation_id
  if (!chat && q.contact_id) {
    const { data } = await db
      .from('conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', q.contact_id)
      .order('last_inbound_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()
    chat = (data as { id?: string } | null)?.id ?? null
  }
  let whatsapp = false
  if (!(await hasWhatsApp(db, accountId))) notes.push('WhatsApp is not connected, so nothing goes on WhatsApp.')
  else if (!(await chatWindowOpen(db, chat))) {
    notes.push('The customer has not written in the last 24 hours, so WhatsApp does not allow it now.')
  } else whatsapp = true

  let payReason: string | null = null
  if (whatsapp) payReason = await quotePaymentBlock(db, accountId, q, chat)
  if (payReason) notes.push(payReason)

  let email: { to: string; mail: { subject: string; text: string; html: string } } | null = null
  if (!(await emailDocTypes(db, accountId)).has('quotation')) notes.push('Email copies of quotations are off in Settings > Invoices.')
  else if (!emailConfigured() || !mailDomain()) notes.push('Email is not set up, so no email goes.')
  else {
    const to = await recipient(db, accountId, q.contact_id, cleanEmail(q.email_to))
    if (!to) notes.push('The customer has no email address, so no email goes.')
    else {
      const settings = await loadInvoiceSettings(db, accountId)
      const business = q.seller.tradeName || q.seller.legalName
      email = {
        to,
        mail: documentEmail({
          kind: 'invoice',
          title: 'Proforma invoice',
          number: q.proforma_number!,
          date: q.proforma_date ?? '',
          total: q.total,
          customerName: q.customer_name,
          business,
          status: 'unpaid',
          dueOrValid: null,
          payLink: null,
          signLink: null,
          color: settings?.brandColor ?? null,
        }),
      }
    }
  }
  return { q, chat, whatsapp, pay: whatsapp && !payReason, email, notes }
}

export async function previewProforma(db: SupabaseClient, accountId: string, quote: QuotationRow): Promise<SendPreview> {
  const p = await plan(db, accountId, quote)
  const path = await ensureProformaPdf(db, accountId, p.q)
  const parts: PreviewPart[] = []
  if (p.whatsapp) {
    parts.push({
      channel: 'whatsapp',
      kind: 'document',
      text: proformaCaption(p.q),
      fileName: `${p.q.proforma_number!.replace(/\//g, '-')}.pdf`,
      fileUrl: privateFileUrl(path),
    })
    if (p.pay) parts.push({ channel: 'whatsapp', kind: 'buttons', text: proformaPayText(p.q), buttons: ['Review and pay'] })
  }
  if (p.email) parts.push({ channel: 'email', kind: 'text', subject: p.email.mail.subject, text: p.email.mail.text })
  return {
    title: `Proforma invoice ${p.q.proforma_number}`,
    recipient: { name: p.q.customer_name, whatsapp: p.q.customer_phone, email: p.email?.to ?? null },
    parts,
    notes: p.notes,
  }
}

export async function sendProforma(db: SupabaseClient, accountId: string, quote: QuotationRow, senderId: string | null) {
  const p = await plan(db, accountId, quote)
  const errors: string[] = []
  let whatsapp = false
  let email = false
  if (p.whatsapp) {
    try {
      const path = await ensureProformaPdf(db, accountId, p.q)
      const { data: signed, error } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(path, 3600)
      if (error || !signed?.signedUrl) throw new Error('Could not make a link to the PDF.')
      const sent = await sendMessageToConversation(db, accountId, {
        conversationId: p.chat!,
        messageType: 'document',
        mediaUrl: signed.signedUrl,
        filename: `${p.q.proforma_number!.replace(/\//g, '-')}.pdf`,
        contentText: proformaCaption(p.q),
        senderId,
      })
      await db.from('messages').update({ media_url: privateFileUrl(path) }).eq('id', sent.messageId)
      whatsapp = true
      if (!p.q.conversation_id) await db.from('quotations').update({ conversation_id: p.chat }).eq('id', p.q.id)
      if (p.pay) {
        const asked = await requestQuotePayment(db, accountId, { ...p.q, conversation_id: p.chat }, senderId, proformaPayText(p.q))
        if ('error' in asked) errors.push(asked.error)
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Sending on WhatsApp failed.')
    }
  }
  if (p.email) {
    try {
      const result = await sendThreadEmail(db, {
        accountId,
        userId: senderId,
        userEmail: null,
        to: p.email.to,
        subject: p.email.mail.subject,
        body: p.email.mail.text,
        html: p.email.mail.html,
        contactId: p.q.contact_id,
        quotationId: p.q.id,
        proforma: true,
      })
      if (result.error) errors.push(result.error)
      else email = true
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Email not sent.')
    }
  }
  if (!whatsapp && !email) throw new InvoiceError(errors[0] ?? p.notes[0] ?? 'The proforma was not sent.')
  await db.from('quotations').update({ proforma_sent_at: new Date().toISOString() }).eq('id', p.q.id)
  return { number: p.q.proforma_number!, whatsapp, email, errors }
}
