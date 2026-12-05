// ============================================================
// WhatsApp Payments (India): "Review and pay" messages.
//
// The business sets up a payment configuration once in WhatsApp
// Manager (Razorpay, PayU, BillDesk, Zaakpay or a plain UPI ID) and
// gives it a name. The CRM then sends an `order_details` interactive
// message that names that configuration; the customer pays by UPI
// inside WhatsApp. For gateway configurations Meta reports the result
// as a `payment` status webhook; for a plain UPI ID there is no
// confirmation, so an agent marks the request paid by hand.
//
// Money is always whole paise (Rs 1 = 100) to avoid float rounding.
// ============================================================

import { META_API_BASE, recipientFields, throwMetaError } from '@/lib/whatsapp/meta-api'

export const PAYMENT_GATEWAYS = ['razorpay', 'payu', 'billdesk', 'zaakpay', 'upi'] as const
export type PaymentGateway = (typeof PAYMENT_GATEWAYS)[number]

export const GOODS_TYPES = ['digital-goods', 'physical-goods'] as const
export type GoodsType = (typeof GOODS_TYPES)[number]

/** UPI's per-transaction ceiling: Rs 5,00,000. */
export const MAX_AMOUNT_PAISE = 5_00_000 * 100
export const MAX_ITEMS = 10
export const ITEM_NAME_MAX = 60
export const CONFIG_NAME_MAX = 60
export const REFERENCE_ID_MAX = 35

export interface PaymentItem {
  name: string
  /** Price of one, in paise. */
  amount: number
  quantity: number
  /** Set when the line came from the catalog (kept for invoices). */
  catalog_item_id?: string
  /** GST rate in percent; `amount` already includes it. */
  gst_rate?: number
  hsn_sac?: string | null
}

/** Persisted on the message (interactive_payload) and sent to Meta. */
export interface InteractivePaymentPayload {
  kind: 'payment'
  header?: undefined
  body: string
  footer?: string
  reference_id: string
  gateway: PaymentGateway
  configuration_name: string
  goods_type: GoodsType
  items: PaymentItem[]
  /** Total in paise - always the sum of the items. */
  total: number
}

export function isPaymentGateway(v: unknown): v is PaymentGateway {
  return typeof v === 'string' && (PAYMENT_GATEWAYS as readonly string[]).includes(v)
}

/** Parse "1,250.50" / "1250" / "₹ 99" into paise. Null when not a positive amount. */
export function rupeesToPaise(input: string | number): number | null {
  const raw = typeof input === 'number' ? String(input) : input
  const cleaned = raw.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '')
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null
  const [whole, frac = ''] = cleaned.split('.')
  const paise = Number(whole) * 100 + Number((frac + '00').slice(0, 2))
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null
}

/** 125050 -> "₹1,250.50"; whole rupees drop the decimals. */
export function formatRupees(paise: number): string {
  const rupees = paise / 100
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees)
}

export function itemsTotal(items: PaymentItem[]): number {
  return items.reduce((sum, it) => sum + it.amount * it.quantity, 0)
}

/** A fresh reference: "LR" + base36 time + random. Max 35, [A-Za-z0-9]. */
export function newReferenceId(now = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase()
  return `LR${now.toString(36).toUpperCase()}${rand}`.slice(0, REFERENCE_ID_MAX)
}

export function validatePaymentPayload(p: Partial<InteractivePaymentPayload>): string | null {
  if (typeof p.reference_id !== 'string' || !/^[A-Za-z0-9_.-]{1,35}$/.test(p.reference_id)) {
    return 'Invalid payment reference.'
  }
  if (!isPaymentGateway(p.gateway)) return 'Choose a payment method in Settings > Payments.'
  if (
    typeof p.configuration_name !== 'string' ||
    p.configuration_name.trim() === '' ||
    p.configuration_name.length > CONFIG_NAME_MAX
  ) {
    return 'Add the payment configuration name in Settings > Payments.'
  }
  if (p.goods_type !== 'digital-goods' && p.goods_type !== 'physical-goods') {
    return 'Invalid goods type.'
  }
  if (!Array.isArray(p.items) || p.items.length === 0) return 'Add at least one item.'
  if (p.items.length > MAX_ITEMS) return `At most ${MAX_ITEMS} items.`
  for (const it of p.items) {
    if (!it || typeof it.name !== 'string' || it.name.trim() === '') return 'Every item needs a name.'
    if (it.name.length > ITEM_NAME_MAX) return `Item names are limited to ${ITEM_NAME_MAX} characters.`
    if (!Number.isSafeInteger(it.amount) || it.amount <= 0) return 'Every item needs a price.'
    if (!Number.isSafeInteger(it.quantity) || it.quantity < 1 || it.quantity > 1000) {
      return 'Quantity must be between 1 and 1000.'
    }
  }
  const total = itemsTotal(p.items)
  if (p.total !== total) return 'The total does not match the items.'
  if (total > MAX_AMOUNT_PAISE) return 'UPI payments are limited to ₹5,00,000.'
  return null
}

/** Meta's `order_details` interactive object for a payload. Pure. */
export function buildOrderDetailsInteractive(p: InteractivePaymentPayload): Record<string, unknown> {
  const money = (value: number) => ({ value, offset: 100 })
  const parameters: Record<string, unknown> = {
    reference_id: p.reference_id,
    type: p.goods_type,
    currency: 'INR',
    total_amount: money(p.total),
    order: {
      status: 'pending',
      items: p.items.map((it, i) => ({
        retailer_id: `item_${i + 1}`,
        name: it.name.trim(),
        amount: money(it.amount),
        quantity: it.quantity,
      })),
      subtotal: money(p.total),
    },
  }
  if (p.gateway === 'upi') {
    // A plain UPI ID set up as a payment configuration in WhatsApp Manager.
    parameters.payment_type = 'upi'
    parameters.payment_configuration = p.configuration_name
  } else {
    parameters.payment_settings = [
      {
        type: 'payment_gateway',
        payment_gateway: { type: p.gateway, configuration_name: p.configuration_name },
      },
    ]
  }
  const interactive: Record<string, unknown> = {
    type: 'order_details',
    body: { text: p.body },
    action: { name: 'review_and_pay', parameters },
  }
  if (p.footer) interactive.footer = { text: p.footer }
  return interactive
}

export async function sendOrderDetails(args: {
  phoneNumberId: string
  accessToken: string
  to: string
  payload: InteractivePaymentPayload
  contextMessageId?: string
}): Promise<{ messageId: string }> {
  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    ...recipientFields(args.to),
    type: 'interactive',
    interactive: buildOrderDetailsInteractive(args.payload),
  }
  if (args.contextMessageId) body.context = { message_id: args.contextMessageId }
  const res = await fetch(`${META_API_BASE}/${args.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${args.accessToken}` },
    body: JSON.stringify(body),
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  const data = await res.json()
  return { messageId: data.messages[0].id }
}

/**
 * Tell the customer the order moved on. WhatsApp keeps showing the
 * order as "pending" in the chat until this arrives.
 */
export async function sendOrderStatus(args: {
  phoneNumberId: string
  accessToken: string
  to: string
  referenceId: string
  status: 'processing' | 'completed' | 'canceled'
  bodyText: string
  description?: string
}): Promise<void> {
  const order: Record<string, unknown> = { status: args.status }
  if (args.description) order.description = args.description.slice(0, 120)
  const res = await fetch(`${META_API_BASE}/${args.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${args.accessToken}` },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      ...recipientFields(args.to),
      type: 'interactive',
      interactive: {
        type: 'order_status',
        body: { text: args.bodyText.slice(0, 1024) },
        action: {
          name: 'review_order',
          parameters: { reference_id: args.referenceId, order },
        },
      },
    }),
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
}

/** One payment status from the `messages` webhook (statuses[].type === 'payment'). */
export interface PaymentStatusUpdate {
  referenceId: string
  /** Our status: paid when captured, failed when the last attempt failed. */
  status: 'paid' | 'failed' | 'pending'
  amount: number | null
  transactionId: string | null
  method: string | null
  error: string | null
}

function str(v: unknown, max = 200): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
}

/** Read a payment status webhook entry. Null when it isn't one. Never throws. */
export function parsePaymentStatus(raw: unknown): PaymentStatusUpdate | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  if (s.type !== 'payment') return null
  const payment = (s.payment ?? {}) as Record<string, unknown>
  const referenceId = str(payment.reference_id, 35)
  if (!referenceId) return null
  const tx = (payment.transaction ?? {}) as Record<string, unknown>
  const amountObj = (payment.amount ?? {}) as Record<string, unknown>
  const value = typeof amountObj.value === 'number' ? amountObj.value : null
  const offset = typeof amountObj.offset === 'number' && amountObj.offset > 0 ? amountObj.offset : 100
  const top = typeof s.status === 'string' ? s.status.toLowerCase() : ''
  const txStatus = typeof tx.status === 'string' ? tx.status.toLowerCase() : ''
  const status: PaymentStatusUpdate['status'] =
    top === 'captured' || txStatus === 'success'
      ? 'paid'
      : top === 'failed' || txStatus === 'failed'
        ? 'failed'
        : 'pending'
  const err = (tx.error ?? null) as Record<string, unknown> | null
  return {
    referenceId,
    status,
    amount: value === null ? null : Math.round((value * 100) / offset),
    transactionId: str(tx.pg_transaction_id) ?? str(tx.id),
    method: str(((tx.method ?? {}) as Record<string, unknown>).type, 40),
    error: err ? str(err.reason) ?? str(err.code) : null,
  }
}

/**
 * Ask Meta for a payment's state (gateway configurations only). Meta
 * advises not to rely on the webhook alone.
 */
export async function lookupPayment(args: {
  phoneNumberId: string
  accessToken: string
  configurationName: string
  referenceId: string
}): Promise<PaymentStatusUpdate | null> {
  const res = await fetch(
    `${META_API_BASE}/${args.phoneNumberId}/payments/${encodeURIComponent(args.configurationName)}/${encodeURIComponent(args.referenceId)}`,
    { headers: { Authorization: `Bearer ${args.accessToken}` } },
  )
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  const data = (await res.json()) as { payments?: Array<Record<string, unknown>> }
  const p = data.payments?.[0]
  if (!p) return null
  const txs = Array.isArray(p.transactions) ? (p.transactions as Array<Record<string, unknown>>) : []
  const success = txs.find((t) => t.status === 'success')
  const last = success ?? txs[txs.length - 1]
  return parsePaymentStatus({
    type: 'payment',
    status: p.status,
    payment: { reference_id: p.reference_id ?? args.referenceId, amount: p.amount, transaction: last ?? {} },
  })
}
