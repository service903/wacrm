// ============================================================
// Send a WhatsApp "Review and pay" request in a chat and record it.
//
// Shared by the inbox (POST /api/payments) and the catalog's "Buy now"
// button (webhook), so both send and record payments the same way.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  formatRupees,
  itemsTotal,
  newReferenceId,
  validatePaymentPayload,
  type InteractivePaymentPayload,
  type PaymentGateway,
  type PaymentItem,
} from '@/lib/payments/whatsapp-pay'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

export const PAYMENT_COLUMNS =
  'id, reference_id, description, items, amount, status, gateway, method, transaction_id, last_error, paid_at, created_at'

export class PaymentRequestError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'PaymentRequestError'
    this.status = status
  }
}

export interface PaymentSettingsRow {
  gateway: string
  configuration_name: string
  goods_type: string
}

/** The account's payment setup, or null when payments are not set up. */
export async function loadPaymentSettings(
  db: SupabaseClient,
  accountId: string,
): Promise<PaymentSettingsRow | null> {
  const { data } = await db
    .from('payment_settings')
    .select('gateway, configuration_name, goods_type')
    .eq('account_id', accountId)
    .maybeSingle()
  return (data as PaymentSettingsRow | null) ?? null
}

/**
 * Sends the request and records it. `db` is the caller's client: the
 * signed-in user's in the inbox, the service client in the webhook.
 * Throws PaymentRequestError (bad input, not set up) or
 * SendMessageError (WhatsApp refused).
 */
export async function createPaymentRequest(
  db: SupabaseClient,
  accountId: string,
  args: {
    conversationId: string
    items: PaymentItem[]
    note?: string
    senderId?: string | null
    settings?: PaymentSettingsRow | null
  },
): Promise<Record<string, unknown> | null> {
  const settings = args.settings ?? (await loadPaymentSettings(db, accountId))
  if (!settings) {
    throw new PaymentRequestError('Payments are not set up yet. An admin can set them up in Settings > Payments.')
  }

  const items = args.items
  const total = itemsTotal(items)
  const note = (args.note ?? '').trim().slice(0, 900)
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
  if (invalid) throw new PaymentRequestError(invalid)

  const sent = await sendMessageToConversation(db, accountId, {
    conversationId: args.conversationId,
    messageType: 'interactive',
    contentText: payload.body,
    interactivePayload: payload,
    senderId: args.senderId ?? null,
  })

  const { data: conv } = await db
    .from('conversations')
    .select('contact_id')
    .eq('id', args.conversationId)
    .eq('account_id', accountId)
    .maybeSingle()

  const { data: row, error } = await supabaseAdmin()
    .from('payments')
    .insert({
      account_id: accountId,
      contact_id: conv?.contact_id ?? null,
      conversation_id: args.conversationId,
      message_id: sent.messageId,
      reference_id: payload.reference_id,
      gateway: payload.gateway,
      configuration_name: payload.configuration_name,
      description: items
        .map((i) => (i.quantity > 1 ? `${i.name} x ${i.quantity}` : i.name))
        .join(', ')
        .slice(0, 500),
      items,
      amount: total,
      created_by: args.senderId ?? null,
    })
    .select(PAYMENT_COLUMNS)
    .single()
  if (error) console.error('[payments] recording the request failed:', error)
  return (row as Record<string, unknown> | null) ?? null
}
