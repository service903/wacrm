// ============================================================
// /api/payments - WhatsApp payment requests (migration 066).
//
//   GET   ?conversationId= - requests in a chat (any member)
//   POST  { conversationId, items: [{ name, price, quantity }], note? }
//         - sends a "Review and pay" message and records it (agent+)
//   PATCH { id, action: "check" | "mark_paid" | "cancel" } (agent+)
//         check     - ask Meta for the latest status (gateways)
//         mark_paid - for a plain UPI ID, after seeing the money arrive
//         cancel    - tell the customer the request is cancelled
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  ITEM_NAME_MAX,
  MAX_ITEMS,
  formatRupees,
  itemsTotal,
  lookupPayment,
  newReferenceId,
  rupeesToPaise,
  sendOrderStatus,
  validatePaymentPayload,
  type InteractivePaymentPayload,
  type PaymentGateway,
  type PaymentItem,
} from '@/lib/payments/whatsapp-pay'
import { SendMessageError, sendMessageToConversation } from '@/lib/whatsapp/send-message'
import { loadAccountWhatsApp } from '@/lib/whatsapp/account-config'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'

function rowToJson(r: Record<string, unknown>) {
  return {
    id: r.id,
    referenceId: r.reference_id,
    description: r.description,
    items: r.items,
    amount: r.amount,
    status: r.status,
    gateway: r.gateway,
    method: r.method,
    transactionId: r.transaction_id,
    lastError: r.last_error,
    paidAt: r.paid_at,
    createdAt: r.created_at,
  }
}

const COLUMNS =
  'id, reference_id, description, items, amount, status, gateway, method, transaction_id, last_error, paid_at, created_at'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const conversationId = new URL(request.url).searchParams.get('conversationId')
    let query = supabase.from('payments').select(COLUMNS).eq('account_id', accountId)
    if (conversationId) query = query.eq('conversation_id', conversationId)
    const { data, error } = await query.order('created_at', { ascending: false }).limit(100)
    if (error) {
      return NextResponse.json(
        { error: 'Could not load payments. Has migration 066 been run in Supabase?' },
        { status: 500 },
      )
    }
    return NextResponse.json({ payments: (data ?? []).map(rowToJson) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const conversationId = typeof body.conversationId === 'string' ? body.conversationId : ''
    if (!conversationId) return NextResponse.json({ error: 'Open a chat first.' }, { status: 400 })

    const { data: settings } = await supabase
      .from('payment_settings')
      .select('gateway, configuration_name, goods_type')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!settings) {
      return NextResponse.json(
        { error: 'Payments are not set up yet. An admin can set them up in Settings > Payments.' },
        { status: 400 },
      )
    }

    const rawItems = Array.isArray(body.items) ? body.items.slice(0, MAX_ITEMS + 1) : []
    const items: PaymentItem[] = []
    for (const raw of rawItems) {
      const it = (raw ?? {}) as Record<string, unknown>
      const name = typeof it.name === 'string' ? it.name.trim().slice(0, ITEM_NAME_MAX) : ''
      const amount = rupeesToPaise(typeof it.price === 'number' || typeof it.price === 'string' ? it.price : '')
      const quantity = Number(it.quantity ?? 1)
      if (!name && amount === null) continue
      if (!name) return NextResponse.json({ error: 'Every item needs a name.' }, { status: 400 })
      if (amount === null) return NextResponse.json({ error: `Enter a valid price for "${name}".` }, { status: 400 })
      items.push({ name, amount, quantity: Number.isInteger(quantity) ? quantity : 1 })
    }

    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 900) : ''
    const total = itemsTotal(items)
    const payload: InteractivePaymentPayload = {
      kind: 'payment',
      body: note || `Please pay ${formatRupees(total)} using the button below.`,
      reference_id: newReferenceId(),
      gateway: settings.gateway as PaymentGateway,
      configuration_name: settings.configuration_name,
      goods_type: settings.goods_type === 'physical-goods' ? 'physical-goods' : 'digital-goods',
      items,
      total,
    }
    const invalid = validatePaymentPayload(payload)
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 })

    let sent
    try {
      sent = await sendMessageToConversation(supabase, accountId, {
        conversationId,
        messageType: 'interactive',
        contentText: payload.body,
        interactivePayload: payload,
        senderId: userId,
      })
    } catch (err) {
      if (err instanceof SendMessageError) {
        return NextResponse.json({ error: err.message }, { status: err.status })
      }
      throw err
    }

    const { data: conv } = await supabase
      .from('conversations')
      .select('contact_id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()

    const { data: row, error } = await supabaseAdmin()
      .from('payments')
      .insert({
        account_id: accountId,
        contact_id: conv?.contact_id ?? null,
        conversation_id: conversationId,
        message_id: sent.messageId,
        reference_id: payload.reference_id,
        gateway: payload.gateway,
        configuration_name: payload.configuration_name,
        description: items.map((i) => (i.quantity > 1 ? `${i.name} x ${i.quantity}` : i.name)).join(', ').slice(0, 500),
        items,
        amount: total,
        created_by: userId,
      })
      .select(COLUMNS)
      .single()
    if (error) console.error('[payments] recording the request failed:', error)
    return NextResponse.json({ payment: row ? rowToJson(row) : null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = typeof body.id === 'string' ? body.id : ''
    const action = body.action
    const db = supabaseAdmin()
    const { data: payment } = await db
      .from('payments')
      .select(`${COLUMNS}, configuration_name, conversation_id, contact:contacts(phone)`)
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!payment) return NextResponse.json({ error: 'Payment not found.' }, { status: 404 })

    const now = new Date().toISOString()
    const contact = (Array.isArray(payment.contact) ? payment.contact[0] : payment.contact) as
      | { phone?: string | null }
      | null

    if (action === 'check') {
      if (payment.gateway === 'upi') {
        return NextResponse.json(
          { error: 'Payments to a UPI ID are not confirmed by WhatsApp. Check your bank app, then mark it paid.' },
          { status: 400 },
        )
      }
      const wa = await loadAccountWhatsApp(accountId)
      if (!wa) return NextResponse.json({ error: 'WhatsApp is not connected.' }, { status: 400 })
      let status
      try {
        status = await lookupPayment({
          ...wa,
          configurationName: payment.configuration_name as string,
          referenceId: payment.reference_id as string,
        })
      } catch (err) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Lookup failed.' }, { status: 400 })
      }
      if (status?.status === 'paid' && payment.status !== 'paid') {
        await db
          .from('payments')
          .update({
            status: 'paid',
            paid_at: now,
            transaction_id: status.transactionId,
            method: status.method,
            last_error: null,
            updated_at: now,
          })
          .eq('id', payment.id)
      } else if (status?.status === 'failed') {
        await db.from('payments').update({ last_error: status.error ?? 'Payment attempt failed', updated_at: now }).eq('id', payment.id)
      }
    } else if (action === 'mark_paid') {
      if (payment.status !== 'pending') {
        return NextResponse.json({ error: 'Only a pending request can be marked paid.' }, { status: 400 })
      }
      await db.from('payments').update({ status: 'paid', paid_at: now, method: 'manual', updated_at: now }).eq('id', payment.id)
      await notifyCustomer(accountId, contact?.phone, payment.reference_id as string, 'completed',
        `Payment of ${formatRupees(payment.amount as number)} received. Thank you!`)
    } else if (action === 'cancel') {
      if (payment.status !== 'pending') {
        return NextResponse.json({ error: 'Only a pending request can be cancelled.' }, { status: 400 })
      }
      await db.from('payments').update({ status: 'canceled', updated_at: now }).eq('id', payment.id)
      await notifyCustomer(accountId, contact?.phone, payment.reference_id as string, 'canceled',
        'This payment request was cancelled.')
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }

    const { data: fresh } = await db.from('payments').select(COLUMNS).eq('id', payment.id).single()
    return NextResponse.json({ payment: fresh ? rowToJson(fresh) : null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** Best effort: WhatsApp shows the order as pending until told otherwise. */
async function notifyCustomer(
  accountId: string,
  phone: string | null | undefined,
  referenceId: string,
  status: 'completed' | 'canceled',
  text: string,
) {
  if (!phone) return
  const wa = await loadAccountWhatsApp(accountId)
  if (!wa) return
  try {
    await sendOrderStatus({ ...wa, to: normalizePhone(phone), referenceId, status, bodyText: text })
  } catch (err) {
    console.warn('[payments] order_status failed:', err instanceof Error ? err.message : err)
  }
}
