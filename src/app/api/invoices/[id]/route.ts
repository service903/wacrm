// ============================================================
// /api/invoices/[id] (migration 070)
//   GET                                   open the PDF (any member)
//   PATCH { action: "resend" | "cancel" | "mark_paid", method? } (agent+)
//   PATCH { action: "edit", customer, placeOfSupply, lines, notes } unpaid only (agent+)
//   DELETE  a cancelled invoice, for good (admin)
//   PATCH { action: "remind" | "pause_reminders" | "resume_reminders" |
//           "pay_link" | "set_due" | "clear_claim", due_date? }
//           payment collection (085)
// ============================================================

import { queueReviewRequest } from '@/lib/reviews/reviews'
import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { delivered, deliveryError } from '@/lib/documents/deliver'
import { editInvoice, ensurePdf, INVOICE_COLUMNS, InvoiceError, loadInvoiceSettings, sendInvoice, type InvoiceRow } from '@/lib/invoices/issue'
import { parseManualInvoice } from '@/lib/invoices/manual'
import { autoReceipt } from '@/lib/invoices/receipt'
import { syncLater } from '@/lib/integrations/document-sync'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import {
  ensurePayToken,
  isDateString,
  loadReminderInvoice,
  loadReminderSettings,
  payPageUrl,
  recordReminder,
  REMINDER_COLUMNS,
  remindInvoice,
} from '@/lib/invoices/reminders'

type Ctx = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function load(accountId: string, id: string): Promise<InvoiceRow | null> {
  if (!UUID_RE.test(id)) return null
  const { data } = await supabaseAdmin()
    .from('invoices')
    .select(INVOICE_COLUMNS)
    .eq('id', id)
    .eq('account_id', accountId)
    .maybeSingle()
  return (data as InvoiceRow | null) ?? null
}

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await getCurrentAccount()
    const { id } = await params
    const invoice = await load(accountId, id)
    if (!invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    const withPdf = await ensurePdf(supabaseAdmin(), accountId, invoice)
    return NextResponse.redirect(new URL(privateFileUrl(withPdf.pdf_path!), request.url), {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    let invoice = await load(accountId, id)
    if (!invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    const now = new Date().toISOString()

    if (body.action === 'resend') {
      if (invoice.status === 'cancelled') {
        return NextResponse.json({ error: 'A cancelled invoice is not sent.' }, { status: 400 })
      }
      // Sent from a chat's "Send invoice": that chat becomes the invoice's.
      const target = typeof body.conversationId === 'string' ? body.conversationId : ''
      if (target && UUID_RE.test(target) && target !== invoice.conversation_id) {
        const { data: conv } = await db
          .from('conversations')
          .select('id, contact_id')
          .eq('id', target)
          .eq('account_id', accountId)
          .maybeSingle()
        if (!conv) return NextResponse.json({ error: 'Chat not found.' }, { status: 404 })
        const c = conv as { id: string; contact_id: string | null }
        const { data: moved } = await db
          .from('invoices')
          .update({ conversation_id: c.id, contact_id: c.contact_id ?? invoice.contact_id, updated_at: now })
          .eq('id', invoice.id)
          .select(INVOICE_COLUMNS)
          .single()
        if (moved) invoice = moved as InvoiceRow
      }
      // whatsapp: false: a typed-in customer with no chat gets the email only.
      invoice = await sendInvoice(db, accountId, invoice, userId, body.whatsapp === false ? { whatsapp: false } : {})
      if (invoice.delivery && !delivered(invoice.delivery)) {
        return NextResponse.json({ error: deliveryError(invoice.delivery), invoice }, { status: 400 })
      }
    } else if (body.action === 'cancel') {
      if (invoice.status === 'cancelled') return NextResponse.json({ invoice })
      const { data } = await db
        .from('invoices')
        .update({ status: 'cancelled', cancelled_at: now, updated_at: now })
        .eq('id', invoice.id)
        .select(INVOICE_COLUMNS)
        .single()
      // The PDF now says CANCELLED; the number stays used, as GST requires.
      invoice = await ensurePdf(db, accountId, data as InvoiceRow, true)
    } else if (body.action === 'edit') {
      const parsed = parseManualInvoice(body)
      if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
      const settings = await loadInvoiceSettings(db, accountId)
      if (!settings) return NextResponse.json({ error: 'Fill in your business details in Settings, Invoices first.' }, { status: 400 })
      try {
        const p = parsed.invoice
        invoice = await editInvoice(db, accountId, settings, invoice, {
          customer: p.customer,
          placeOfSupply: p.placeOfSupply,
          exportType: p.exportType,
          lines: p.lines,
          notes: p.notes,
        })
      } catch (err) {
        if (err instanceof InvoiceError) return NextResponse.json({ error: err.message }, { status: err.status })
        throw err
      }
    } else if (body.action === 'mark_paid') {
      if (invoice.status !== 'unpaid') {
        return NextResponse.json({ error: 'Only an unpaid invoice can be marked paid.' }, { status: 400 })
      }
      const method = typeof body.method === 'string' && body.method.trim() ? body.method.trim().slice(0, 30) : 'manual'
      // The bank's UTR, a cheque number and so on: printed on the invoice and receipt.
      const reference = typeof body.reference === 'string' ? body.reference.trim().slice(0, 60) : ''
      const { data } = await db
        .from('invoices')
        .update({ status: 'paid', paid_at: now, payment_method: method, updated_at: now, ...(reference ? { transaction_id: reference } : {}) })
        .eq('id', invoice.id)
        .eq('status', 'unpaid')
        .select(INVOICE_COLUMNS)
        .single()
      if (!data) return NextResponse.json({ error: 'Only an unpaid invoice can be marked paid.' }, { status: 400 })
      invoice = await ensurePdf(db, accountId, data as InvoiceRow, true)
      await autoReceipt(db, accountId, invoice.id, userId)
      invoice = (await load(accountId, invoice.id)) ?? invoice
    } else if (
      body.action === 'remind' ||
      body.action === 'pause_reminders' ||
      body.action === 'resume_reminders' ||
      body.action === 'pay_link' ||
      body.action === 'set_due' ||
      body.action === 'clear_claim'
    ) {
      return await collection(db, accountId, userId, invoice, body)
    } else if (body.action === 'review') {
      // Ask this customer for a Google review now (migration 088).
      if (!invoice.contact_id) return NextResponse.json({ error: 'This invoice has no contact to ask.' }, { status: 400 })
      const reason = await queueReviewRequest(db, accountId, invoice.contact_id, invoice.id)
      if (reason) return NextResponse.json({ error: reason }, { status: 400 })
      return NextResponse.json({ invoice, queued: true })
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }
    syncLater(db, accountId, { invoiceId: invoice.id })
    return NextResponse.json({ invoice })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * Deletes a cancelled invoice and its PDF for good (admin). Unpaid and
 * paid invoices must be cancelled first, so nothing real goes by mistake.
 */
export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('admin')
    const { id } = await params
    const invoice = await load(accountId, id)
    if (!invoice) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 })
    if (invoice.status !== 'cancelled') {
      return NextResponse.json({ error: 'Cancel the invoice first, then delete it.' }, { status: 400 })
    }
    const db = supabaseAdmin()
    const { error } = await db.from('invoices').delete().eq('id', invoice.id).eq('account_id', accountId).eq('status', 'cancelled')
    if (error) throw error
    if (invoice.pdf_path) await db.storage.from(PRIVATE_FILES_BUCKET).remove([invoice.pdf_path]).catch(() => undefined)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Payment collection actions. They need migration 085. */
async function collection(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  userId: string,
  invoice: InvoiceRow,
  body: Record<string, unknown>,
) {
  const inv = await loadReminderInvoice(db, accountId, invoice.id).catch(() => null)
  if (!inv) {
    return NextResponse.json(
      { error: 'Payment reminders need migration 085 to be run in Supabase.' },
      { status: 500 },
    )
  }
  if (inv.status !== 'unpaid') {
    return NextResponse.json({ error: 'Only an unpaid invoice can be chased.' }, { status: 400 })
  }
  const now = new Date().toISOString()
  const fields = `id, ${REMINDER_COLUMNS}`

  if (body.action === 'pay_link') {
    const token = await ensurePayToken(db, inv)
    const url = payPageUrl(token)
    if (!url) return NextResponse.json({ error: 'Set NEXT_PUBLIC_SITE_URL so pay links can be made.' }, { status: 500 })
    return NextResponse.json({ url })
  }

  if (body.action === 'remind') {
    const settings = await loadReminderSettings(db, accountId)
    const { reason, delivery } = await remindInvoice(db, inv, settings, { allowText: true, senderId: userId })
    await recordReminder(db, inv, reason)
    const { data } = await db.from('invoices').select(fields).eq('id', inv.id).single()
    return NextResponse.json({ invoice: data, delivery, ...(reason ? { error: reason } : {}) }, { status: reason ? 400 : 200 })
  }

  let patch: Record<string, unknown>
  if (body.action === 'set_due') {
    if (!isDateString(body.due_date)) return NextResponse.json({ error: 'Choose a due date.' }, { status: 400 })
    // A new due date starts the reminder plan again.
    patch = { due_date: body.due_date, reminders_sent: 0, reminder_error: null }
  } else if (body.action === 'clear_claim') {
    // The money did not arrive: forget the claim and chase again.
    patch = { paid_claim: null, reminders_paused: false }
  } else {
    patch = { reminders_paused: body.action === 'pause_reminders' }
  }
  const { data, error } = await db
    .from('invoices')
    .update({ ...patch, updated_at: now })
    .eq('id', inv.id)
    .select(fields)
    .single()
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
  return NextResponse.json({ invoice: data })
}
