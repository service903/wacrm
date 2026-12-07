// ============================================================
// Online store order messages (Shopify and WooCommerce) - pure, no I/O.
//
// A shop sends order webhooks to /api/stores/webhook/<token>. This file
// checks the signature, reads the order into one shape for both
// platforms, decides which event it is, and fills the WhatsApp
// template variables the business chose in Settings > Online store.
// ============================================================

import { createHmac, timingSafeEqual } from 'node:crypto'

export const STORE_PLATFORMS = ['shopify', 'woocommerce'] as const
export type StorePlatform = (typeof STORE_PLATFORMS)[number]

export function isStorePlatform(value: unknown): value is StorePlatform {
  return value === 'shopify' || value === 'woocommerce'
}

export const STORE_EVENTS = ['order_placed', 'order_shipped', 'order_cancelled', 'abandoned_cart'] as const
export type StoreEvent = (typeof STORE_EVENTS)[number]

/** Which events each platform can send. WooCommerce has no abandoned cart webhook. */
export const PLATFORM_EVENTS: Record<StorePlatform, StoreEvent[]> = {
  shopify: ['order_placed', 'order_shipped', 'order_cancelled', 'abandoned_cart'],
  woocommerce: ['order_placed', 'order_shipped', 'order_cancelled'],
}

/** Order details a template variable can be filled with. */
export const ORDER_FIELDS = [
  'customer_name',
  'first_name',
  'order_number',
  'total',
  'items',
  'store_name',
  'order_link',
  'tracking_number',
  'tracking_link',
  'checkout_link',
  'payment_method',
] as const
export type OrderField = (typeof ORDER_FIELDS)[number]

export function isOrderField(value: unknown): value is OrderField {
  return typeof value === 'string' && (ORDER_FIELDS as readonly string[]).includes(value)
}

/** What the business chose for one event. */
export interface EventRule {
  enabled: boolean
  templateName: string
  language: string
  /** One order field per template body variable, in the template's order. */
  body: OrderField[]
  /** For a template with a text header that has a variable. */
  header?: OrderField | null
  /** Abandoned cart only: minutes to wait before the reminder. */
  delayMinutes?: number
}

export type StoreRules = Partial<Record<StoreEvent, EventRule>>

export const DEFAULT_CART_DELAY_MINUTES = 60
export const MIN_CART_DELAY_MINUTES = 15
export const MAX_CART_DELAY_MINUTES = 72 * 60

/** Keeps only well formed rules (the settings API stores what this returns). */
export function sanitizeRules(raw: unknown, platform: StorePlatform): StoreRules {
  const out: StoreRules = {}
  if (!raw || typeof raw !== 'object') return out
  for (const event of PLATFORM_EVENTS[platform]) {
    const r = (raw as Record<string, unknown>)[event]
    if (!r || typeof r !== 'object') continue
    const rule = r as Record<string, unknown>
    const templateName = typeof rule.templateName === 'string' ? rule.templateName.trim().slice(0, 512) : ''
    const language = typeof rule.language === 'string' ? rule.language.trim().slice(0, 15) : ''
    const body = Array.isArray(rule.body) ? rule.body.filter(isOrderField).slice(0, 20) : []
    const header = isOrderField(rule.header) ? rule.header : null
    const clean: EventRule = {
      enabled: rule.enabled === true && templateName.length > 0,
      templateName,
      language: language || 'en',
      body,
      header,
    }
    if (event === 'abandoned_cart') {
      const n = Number(rule.delayMinutes)
      clean.delayMinutes = Number.isFinite(n)
        ? Math.min(MAX_CART_DELAY_MINUTES, Math.max(MIN_CART_DELAY_MINUTES, Math.round(n)))
        : DEFAULT_CART_DELAY_MINUTES
    }
    out[event] = clean
  }
  return out
}

// ---------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------

/**
 * Shopify and WooCommerce both sign the raw body with HMAC-SHA256 and
 * send it base64 encoded (X-Shopify-Hmac-Sha256 / X-WC-Webhook-Signature).
 */
export function verifyStoreSignature(rawBody: string, secret: string, signature: string | null): boolean {
  if (!secret || !signature) return false
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest()
  let supplied: Buffer
  try {
    supplied = Buffer.from(signature.trim(), 'base64')
  } catch {
    return false
  }
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

export function signatureHeader(platform: StorePlatform): string {
  return platform === 'shopify' ? 'x-shopify-hmac-sha256' : 'x-wc-webhook-signature'
}

export function topicHeader(platform: StorePlatform): string {
  return platform === 'shopify' ? 'x-shopify-topic' : 'x-wc-webhook-topic'
}

/** WooCommerce pings the delivery URL with `webhook_id=<n>` when a webhook is saved. */
export function isWooPing(rawBody: string): boolean {
  return /^webhook_id=\d+$/.test(rawBody.trim())
}

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

/** One order (or Shopify checkout) in a shape both platforms share. */
export interface StoreOrder {
  /** Order id, or the checkout token for an abandoned cart. */
  externalId: string
  /** Shopify: the checkout token an order came from (to stop its cart reminder). */
  checkoutToken: string | null
  orderNumber: string
  customerName: string
  firstName: string
  phone: string | null
  email: string | null
  total: string
  items: string
  orderLink: string
  trackingNumber: string
  trackingLink: string
  checkoutLink: string
  paymentMethod: string
  /** Shopify checkout: the customer finished and placed the order. */
  completed: boolean
}

export interface ParsedStoreEvent {
  event: StoreEvent
  order: StoreOrder
}

type Json = Record<string, unknown>

function obj(v: unknown): Json {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {}
}
function str(v: unknown): string {
  if (typeof v === 'string') return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return ''
}
function firstNonEmpty(...values: unknown[]): string {
  for (const v of values) {
    const s = str(v)
    if (s) return s
  }
  return ''
}

const CURRENCY_SYMBOLS: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AED: 'AED ' }

/** "1234.5" + "INR" > "₹1,234.50" (Indian digit grouping for INR). */
export function formatTotal(amount: string, currency: string): string {
  const n = Number(amount)
  const code = currency.toUpperCase()
  if (!amount || !Number.isFinite(n)) return amount || '-'
  const formatted = n.toLocaleString(code === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  const symbol = CURRENCY_SYMBOLS[code]
  return symbol ? `${symbol}${formatted}` : `${code} ${formatted}`.trim()
}

function itemsSummary(lineItems: unknown, nameKey: 'title' | 'name'): string {
  if (!Array.isArray(lineItems)) return ''
  const parts = lineItems
    .map((li) => {
      const o = obj(li)
      const name = firstNonEmpty(o[nameKey], o.name, o.title)
      const qty = Number(o.quantity)
      if (!name) return ''
      return Number.isFinite(qty) && qty > 1 ? `${name} x ${qty}` : name
    })
    .filter(Boolean)
  const joined = parts.join(', ')
  return joined.length > 200 ? `${joined.slice(0, 197)}...` : joined
}

function joinName(first: unknown, last: unknown): string {
  return [str(first), str(last)].filter(Boolean).join(' ')
}

function readShopify(body: Json, isCheckout: boolean): StoreOrder {
  const customer = obj(body.customer)
  const billing = obj(body.billing_address)
  const shipping = obj(body.shipping_address)
  const name = firstNonEmpty(
    joinName(customer.first_name, customer.last_name),
    joinName(shipping.first_name, shipping.last_name),
    shipping.name,
    joinName(billing.first_name, billing.last_name),
    billing.name,
  )
  const firstName = firstNonEmpty(customer.first_name, shipping.first_name, billing.first_name, name.split(' ')[0])
  const fulfillments = Array.isArray(body.fulfillments) ? body.fulfillments.map(obj) : []
  const lastFulfillment = fulfillments[fulfillments.length - 1] ?? {}
  const trackingUrls = Array.isArray(lastFulfillment.tracking_urls) ? lastFulfillment.tracking_urls : []
  const gateways = Array.isArray(body.payment_gateway_names) ? body.payment_gateway_names : []
  const token = firstNonEmpty(body.token)
  return {
    externalId: isCheckout ? token || str(body.id) : str(body.id),
    checkoutToken: isCheckout ? token || null : firstNonEmpty(body.checkout_token) || null,
    orderNumber: firstNonEmpty(body.name, body.order_number, body.id),
    customerName: name,
    firstName,
    phone: firstNonEmpty(body.phone, customer.phone, shipping.phone, billing.phone) || null,
    email: firstNonEmpty(body.email, customer.email) || null,
    total: formatTotal(firstNonEmpty(body.total_price, body.subtotal_price), firstNonEmpty(body.currency, body.presentment_currency)),
    items: itemsSummary(body.line_items, 'title'),
    orderLink: firstNonEmpty(body.order_status_url),
    trackingNumber: firstNonEmpty(lastFulfillment.tracking_number),
    trackingLink: firstNonEmpty(lastFulfillment.tracking_url, trackingUrls[0]),
    checkoutLink: firstNonEmpty(body.abandoned_checkout_url),
    paymentMethod: gateways.map(str).filter(Boolean).join(', '),
    completed: isCheckout && Boolean(body.completed_at),
  }
}

function readWoo(body: Json, source: string): StoreOrder {
  const billing = obj(body.billing)
  const shipping = obj(body.shipping)
  const name = firstNonEmpty(
    joinName(billing.first_name, billing.last_name),
    joinName(shipping.first_name, shipping.last_name),
  )
  const id = str(body.id)
  const base = source && /^https?:\/\//i.test(source) ? source.replace(/\/+$/, '') : ''
  return {
    externalId: id,
    checkoutToken: null,
    orderNumber: firstNonEmpty(body.number, id),
    customerName: name,
    firstName: firstNonEmpty(billing.first_name, shipping.first_name, name.split(' ')[0]),
    phone: firstNonEmpty(billing.phone, shipping.phone) || null,
    email: firstNonEmpty(billing.email) || null,
    total: formatTotal(str(body.total), str(body.currency)),
    items: itemsSummary(body.line_items, 'name'),
    orderLink: base && id ? `${base}/my-account/view-order/${id}/` : '',
    trackingNumber: '',
    trackingLink: '',
    checkoutLink: '',
    paymentMethod: firstNonEmpty(body.payment_method_title),
    completed: false,
  }
}

/**
 * Turn one webhook into the event(s) it means, or none.
 *
 * Shopify topics: orders/create > placed, orders/fulfilled > shipped,
 * orders/cancelled > cancelled, checkouts/create|update > abandoned cart
 * (the reminder waits; a completed checkout cancels it).
 *
 * WooCommerce: order.created / order.updated by status. "pending" means
 * the customer has not paid yet, so the placed message waits for
 * "processing" (paid or cash on delivery) or "on-hold" (bank transfer).
 */
export function parseStoreWebhook(args: {
  platform: StorePlatform
  topic: string
  body: unknown
  /** WooCommerce: the X-WC-Webhook-Source header (the shop's address). */
  source?: string | null
}): ParsedStoreEvent | null {
  const body = obj(args.body)
  const topic = args.topic.trim().toLowerCase()

  if (args.platform === 'shopify') {
    switch (topic) {
      case 'orders/create':
        return { event: 'order_placed', order: readShopify(body, false) }
      case 'orders/fulfilled':
        return { event: 'order_shipped', order: readShopify(body, false) }
      case 'orders/cancelled':
        return { event: 'order_cancelled', order: readShopify(body, false) }
      case 'checkouts/create':
      case 'checkouts/update':
        return { event: 'abandoned_cart', order: readShopify(body, true) }
      default:
        return null
    }
  }

  if (topic !== 'order.created' && topic !== 'order.updated') return null
  const status = str(body.status).toLowerCase()
  const order = readWoo(body, args.source ?? '')
  if (status === 'processing' || status === 'on-hold') return { event: 'order_placed', order }
  if (status === 'completed') return { event: 'order_shipped', order }
  if (status === 'cancelled') return { event: 'order_cancelled', order }
  return null
}

// ---------------------------------------------------------------------------
// Phone numbers and template values
// ---------------------------------------------------------------------------

/**
 * Shops often save Indian numbers without the country code ("98470
 * 12345", "098470 12345"). Returns "+<country><number>" or null.
 */
export function normalizeStorePhone(raw: string | null | undefined, countryCode: string): string | null {
  if (!raw) return null
  const cc = (countryCode || '').replace(/\D/g, '')
  const hadPlus = raw.trim().startsWith('+')
  let digits = raw.replace(/\D/g, '')
  if (!digits) return null
  if (digits.startsWith('00')) return digits.length >= 10 ? `+${digits.slice(2)}` : null
  if (hadPlus) return digits.length >= 8 ? `+${digits}` : null
  if (digits.startsWith('0')) digits = digits.replace(/^0+/, '')
  if (cc && digits.startsWith(cc) && digits.length > 10) return `+${digits}`
  if (cc && digits.length >= 6 && digits.length <= 10) return `+${cc}${digits}`
  return digits.length >= 8 ? `+${digits}` : null
}

export function orderFieldValue(order: StoreOrder, field: OrderField, storeName: string): string {
  switch (field) {
    case 'customer_name':
      return order.customerName
    case 'first_name':
      return order.firstName
    case 'order_number':
      return order.orderNumber
    case 'total':
      return order.total
    case 'items':
      return order.items
    case 'store_name':
      return storeName
    case 'order_link':
      return order.orderLink
    case 'tracking_number':
      return order.trackingNumber
    case 'tracking_link':
      return order.trackingLink
    case 'checkout_link':
      return order.checkoutLink
    case 'payment_method':
      return order.paymentMethod
  }
}

/**
 * WhatsApp rejects template values that are empty or contain new
 * lines, tabs or more than four spaces in a row.
 */
export function cleanTemplateValue(value: string, fallback = '-'): string {
  const v = value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {4,}/g, '   ')
    .trim()
  return (v || fallback).slice(0, 1000)
}

export function buildTemplateValues(
  rule: EventRule,
  order: StoreOrder,
  storeName: string,
): { body: string[]; headerText?: string } {
  const body = rule.body.map((f) => cleanTemplateValue(orderFieldValue(order, f, storeName)))
  const out: { body: string[]; headerText?: string } = { body }
  if (rule.header) out.headerText = cleanTemplateValue(orderFieldValue(order, rule.header, storeName))
  return out
}
