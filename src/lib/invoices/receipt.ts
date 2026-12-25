// Payment receipts for paid invoices (migration 128). WhatsApp takes a
// file only within 24 hours of the customer's last message; email goes as
// well when invoice emails are on. Sending by itself after a payment is
// off until switched on in Settings > Invoices.

import type { SupabaseClient } from '@supabase/supabase-js'

import { hasWhatsApp } from '@/lib/compliance/reminders'
import { cleanEmail, emailDocTypes, recipient } from '@/lib/documents/deliver'
import { mailDomain } from '@/lib/email/mailbox'
import { emailConfigured } from '@/lib/email/resend'
import { sendThreadEmail } from '@/lib/email/store'
import { chatWindowOpen } from '@/lib/esign/esign'
import { financialYear, formatAmount, indiaDate, invoiceNumber } from '@/lib/invoices/gst'
import { INVOICE_COLUMNS, InvoiceError, type InvoiceRow } from '@/lib/invoices/issue'
import { ensureReceiptPdf } from '@/lib/invoices/receipt-pdf'
import type { PreviewPart, SendPreview } from '@/lib/send-preview/types'
import { privateFileUrl, PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

export function receiptBlock(inv: Pick<InvoiceRow, 'status'>): string | null {
  return inv.status === 'paid' ? null : 'A receipt is made once the invoice is paid.'
}

async function loadRow(db: SupabaseClient, accountId: string, id: string): Promise<InvoiceRow | null> {
  const { data } = await db.from('invoices').select(INVOICE_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  return (data as InvoiceRow | null) ?? null
}

/** Gives the invoice its receipt number the first time. It keeps that number after. */
export async function assignReceipt(db: SupabaseClient, accountId: string, inv: InvoiceRow): Promise<InvoiceRow> {
  const blocked = receiptBlock(inv)
  if (blocked) throw new InvoiceError(blocked)
  if (inv.receipt_number) return inv
  const date = indiaDate(inv.paid_at ? new Date(inv.paid_at) : new Date())
  const fy = financialYear(date)
  const { data: seq, error: seqError } = await db.rpc('next_receipt_seq', { p_account_id: accountId, p_fy: fy })
  if (seqError || typeof seq !== 'number') throw new InvoiceError('Could not get the next receipt number.', 500)
  const { error } = await db
    .from('invoices')
    .update({ receipt_number: invoiceNumber('RC', fy, seq), receipt_date: date, updated_at: new Date().toISOString() })
    .eq('id', inv.id)
    .eq('account_id', accountId)
    .is('receipt_number', null)
  if (error) throw new InvoiceError('Could not save the receipt number.', 500)
  // Read back: two people may have asked at once, and the first number stays.
  const saved = await loadRow(db, accountId, inv.id)
  if (!saved?.receipt_number) throw new InvoiceError('Could not save the receipt number.', 500)
  return saved
}

export function receiptCaption(inv: Pick<InvoiceRow, 'receipt_number' | 'number' | 'total' | 'transaction_id'>): string {
  const ref = inv.transaction_id ? ` Transaction ref ${inv.transaction_id}.` : ''
  return `We received ₹${formatAmount(inv.total)} with thanks. Receipt ${inv.receipt_number} for invoice ${inv.number}.${ref}`
}

export function receiptEmail(inv: InvoiceRow) {
  const business = inv.seller.tradeName || inv.seller.legalName
  const subject = `Payment receipt ${inv.receipt_number} from ${business}`
  const lines = [
    `Dear ${inv.customer_name || 'Customer'},`,
    receiptCaption(inv),
    'The receipt is attached. If you have any questions, simply reply to this email.',
    `Regards,\n${business}`,
  ]
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return { subject, text: lines.join('\n\n'), html: lines.map((l) => `<p>${esc(l).replace(/\n/g, '<br>')}</p>`).join('') }
}

/** Everything a send would do, worked out once for both the preview and the send. */
async function plan(db: SupabaseClient, accountId: string, invoice: InvoiceRow) {
  const inv = await assignReceipt(db, accountId, invoice)
  const notes: string[] = []

  let chat: string | null = inv.conversation_id
  if (!chat && inv.contact_id) {
    const { data } = await db
      .from('conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', inv.contact_id)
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

  let email: { to: string; mail: ReturnType<typeof receiptEmail> } | null = null
  if (!(await emailDocTypes(db, accountId)).has('invoice')) notes.push('Email copies of invoices are off in Settings > Invoices.')
  else if (!emailConfigured() || !mailDomain()) notes.push('Email is not set up, so no email goes.')
  else {
    const to = await recipient(db, accountId, inv.contact_id, cleanEmail(inv.email_to))
    if (!to) notes.push('The customer has no email address, so no email goes.')
    else email = { to, mail: receiptEmail(inv) }
  }
  return { inv, chat, whatsapp, email, notes }
}

const fileName = (inv: InvoiceRow) => `${inv.receipt_number!.replace(/\//g, '-')}.pdf`

export async function previewReceipt(db: SupabaseClient, accountId: string, invoice: InvoiceRow): Promise<SendPreview> {
  const p = await plan(db, accountId, invoice)
  const path = await ensureReceiptPdf(db, accountId, p.inv)
  const parts: PreviewPart[] = []
  if (p.whatsapp) {
    parts.push({ channel: 'whatsapp', kind: 'document', text: receiptCaption(p.inv), fileName: fileName(p.inv), fileUrl: privateFileUrl(path) })
  }
  if (p.email) parts.push({ channel: 'email', kind: 'text', subject: p.email.mail.subject, text: p.email.mail.text })
  return {
    title: `Payment receipt ${p.inv.receipt_number}`,
    recipient: { name: p.inv.customer_name, whatsapp: p.inv.customer_phone, email: p.email?.to ?? null },
    parts,
    notes: p.notes,
  }
}

export async function sendReceipt(db: SupabaseClient, accountId: string, invoice: InvoiceRow, senderId: string | null) {
  const p = await plan(db, accountId, invoice)
  const errors: string[] = []
  let whatsapp = false
  let email = false
  if (p.whatsapp) {
    try {
      const path = await ensureReceiptPdf(db, accountId, p.inv)
      const { data: signed, error } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(path, 3600)
      if (error || !signed?.signedUrl) throw new Error('Could not make a link to the PDF.')
      const sent = await sendMessageToConversation(db, accountId, {
        conversationId: p.chat!,
        messageType: 'document',
        mediaUrl: signed.signedUrl,
        filename: fileName(p.inv),
        contentText: receiptCaption(p.inv),
        senderId,
      })
      await db.from('messages').update({ media_url: privateFileUrl(path) }).eq('id', sent.messageId)
      whatsapp = true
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
        contactId: p.inv.contact_id,
        invoiceId: p.inv.id,
        receipt: true,
      })
      if (result.error) errors.push(result.error)
      else email = true
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Email not sent.')
    }
  }
  if (!whatsapp && !email) throw new InvoiceError(errors[0] ?? p.notes[0] ?? 'The receipt was not sent.')
  await db.from('invoices').update({ receipt_sent_at: new Date().toISOString() }).eq('id', p.inv.id)
  return { number: p.inv.receipt_number!, whatsapp, email, errors }
}

/**
 * After a payment: sends the receipt once, when the business has switched
 * that on. Never throws, so it cannot upset the payment itself.
 */
export async function autoReceipt(db: SupabaseClient, accountId: string, invoiceId: string, senderId: string | null = null): Promise<void> {
  try {
    const { data } = await db.from('invoice_settings').select('receipt_auto').eq('account_id', accountId).maybeSingle()
    if ((data as { receipt_auto?: boolean } | null)?.receipt_auto !== true) return
    // Claim it first: a payment can be reported more than once.
    const { data: claimed } = await db
      .from('invoices')
      .update({ receipt_sent_at: new Date().toISOString() })
      .eq('id', invoiceId)
      .eq('account_id', accountId)
      .eq('status', 'paid')
      .is('receipt_sent_at', null)
      .select('id')
    if (!claimed || claimed.length === 0) return
    try {
      const inv = await loadRow(db, accountId, invoiceId)
      if (!inv) throw new Error('Invoice not found.')
      await sendReceipt(db, accountId, inv, senderId)
    } catch (err) {
      await db.from('invoices').update({ receipt_sent_at: null }).eq('id', invoiceId)
      throw err
    }
  } catch (err) {
    console.warn('[receipts] not sent:', err instanceof Error ? err.message : err)
  }
}
