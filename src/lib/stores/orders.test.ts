import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import {
  buildTemplateValues,
  cleanTemplateValue,
  formatTotal,
  isWooPing,
  normalizeStorePhone,
  parseStoreWebhook,
  sanitizeRules,
  verifyStoreSignature,
  type EventRule,
} from './orders'

const sign = (body: string, secret: string) => createHmac('sha256', secret).update(body, 'utf8').digest('base64')

const shopifyOrder = {
  id: 5501,
  name: '#1001',
  order_number: 1001,
  total_price: '41990.00',
  currency: 'INR',
  phone: null,
  email: 'anil@example.com',
  checkout_token: 'chk_abc',
  order_status_url: 'https://zenith.myshopify.com/orders/xyz',
  payment_gateway_names: ['Cash on Delivery (COD)'],
  customer: { first_name: 'Anil', last_name: 'Kumar', phone: '+91 98470 12345' },
  shipping_address: { phone: '9847000000', first_name: 'Anil', last_name: 'Kumar' },
  line_items: [
    { title: 'CoolBreeze 1.5 ton AC', quantity: 1 },
    { title: 'Stabiliser', quantity: 2 },
  ],
  fulfillments: [{ tracking_number: 'BD123', tracking_url: 'https://track.example/BD123' }],
}

describe('verifyStoreSignature', () => {
  const body = JSON.stringify({ id: 1 })
  it('accepts the right signature', () => {
    expect(verifyStoreSignature(body, 's3cret-value', sign(body, 's3cret-value'))).toBe(true)
  })
  it('rejects a wrong secret, a changed body and a missing header', () => {
    expect(verifyStoreSignature(body, 'other-secret', sign(body, 's3cret-value'))).toBe(false)
    expect(verifyStoreSignature(`${body} `, 's3cret-value', sign(body, 's3cret-value'))).toBe(false)
    expect(verifyStoreSignature(body, 's3cret-value', null)).toBe(false)
    expect(verifyStoreSignature(body, '', sign(body, ''))).toBe(false)
  })
})

describe('parseStoreWebhook - Shopify', () => {
  it('maps topics to events', () => {
    const p = (topic: string) => parseStoreWebhook({ platform: 'shopify', topic, body: shopifyOrder })?.event
    expect(p('orders/create')).toBe('order_placed')
    expect(p('orders/fulfilled')).toBe('order_shipped')
    expect(p('orders/cancelled')).toBe('order_cancelled')
    expect(p('orders/paid')).toBeUndefined()
  })

  it('reads the order details', () => {
    const parsed = parseStoreWebhook({ platform: 'shopify', topic: 'orders/fulfilled', body: shopifyOrder })!
    expect(parsed.order).toMatchObject({
      externalId: '5501',
      checkoutToken: 'chk_abc',
      orderNumber: '#1001',
      customerName: 'Anil Kumar',
      firstName: 'Anil',
      phone: '+91 98470 12345',
      email: 'anil@example.com',
      total: '₹41,990.00',
      items: 'CoolBreeze 1.5 ton AC, Stabiliser x 2',
      trackingNumber: 'BD123',
      trackingLink: 'https://track.example/BD123',
      paymentMethod: 'Cash on Delivery (COD)',
    })
  })

  it('reads a checkout as a cart, keyed by its token', () => {
    const parsed = parseStoreWebhook({
      platform: 'shopify',
      topic: 'checkouts/update',
      body: {
        id: 77,
        token: 'chk_abc',
        abandoned_checkout_url: 'https://zenith.myshopify.com/recover/1',
        total_price: '500',
        currency: 'INR',
        phone: '9847012345',
        completed_at: null,
        line_items: [{ title: 'Kettle', quantity: 1 }],
      },
    })!
    expect(parsed.event).toBe('abandoned_cart')
    expect(parsed.order.externalId).toBe('chk_abc')
    expect(parsed.order.checkoutLink).toBe('https://zenith.myshopify.com/recover/1')
    expect(parsed.order.completed).toBe(false)
  })
})

describe('parseStoreWebhook - WooCommerce', () => {
  const order = (status: string) => ({
    id: 321,
    number: '321',
    status,
    total: '2999.00',
    currency: 'INR',
    payment_method_title: 'UPI',
    billing: { first_name: 'Priya', last_name: 'Menon', phone: '098470 55555', email: 'p@example.com' },
    line_items: [{ name: 'Mixer grinder', quantity: 1 }],
  })
  const p = (topic: string, status: string) =>
    parseStoreWebhook({ platform: 'woocommerce', topic, body: order(status), source: 'https://shop.example/' })

  it('waits for payment before the placed message', () => {
    expect(p('order.created', 'pending')).toBeNull()
    expect(p('order.updated', 'processing')?.event).toBe('order_placed')
    expect(p('order.created', 'on-hold')?.event).toBe('order_placed')
  })

  it('maps completed and cancelled', () => {
    expect(p('order.updated', 'completed')?.event).toBe('order_shipped')
    expect(p('order.updated', 'cancelled')?.event).toBe('order_cancelled')
    expect(p('order.updated', 'refunded')).toBeNull()
    expect(p('product.updated', 'completed')).toBeNull()
  })

  it('builds the customer order link from the shop address', () => {
    expect(p('order.updated', 'processing')?.order.orderLink).toBe('https://shop.example/my-account/view-order/321/')
    expect(p('order.updated', 'processing')?.order.customerName).toBe('Priya Menon')
  })

  it('recognises the save ping', () => {
    expect(isWooPing('webhook_id=12')).toBe(true)
    expect(isWooPing('{"id":1}')).toBe(false)
  })
})

describe('normalizeStorePhone', () => {
  it('adds the country code to local numbers', () => {
    expect(normalizeStorePhone('98470 12345', '91')).toBe('+919847012345')
    expect(normalizeStorePhone('098470-12345', '91')).toBe('+919847012345')
    expect(normalizeStorePhone('919847012345', '91')).toBe('+919847012345')
  })
  it('keeps numbers that already have a country code', () => {
    expect(normalizeStorePhone('+971 50 123 4567', '91')).toBe('+971501234567')
    expect(normalizeStorePhone('0044 7700 900123', '91')).toBe('+447700900123')
  })
  it('rejects empty or too short numbers', () => {
    expect(normalizeStorePhone('', '91')).toBeNull()
    expect(normalizeStorePhone(null, '91')).toBeNull()
    expect(normalizeStorePhone('12', '91')).toBeNull()
  })
})

describe('template values', () => {
  it('formats totals', () => {
    expect(formatTotal('123456.5', 'INR')).toBe('₹1,23,456.50')
    expect(formatTotal('10', 'usd')).toBe('$10.00')
    expect(formatTotal('', 'INR')).toBe('-')
  })

  it('never sends empty values or new lines', () => {
    expect(cleanTemplateValue('')).toBe('-')
    expect(cleanTemplateValue('a\nb\tc')).toBe('a b c')
    expect(cleanTemplateValue('a      b')).toBe('a   b')
  })

  it('fills the body and header in the chosen order', () => {
    const parsed = parseStoreWebhook({ platform: 'shopify', topic: 'orders/create', body: shopifyOrder })!
    const rule: EventRule = {
      enabled: true,
      templateName: 'order_placed',
      language: 'en',
      body: ['first_name', 'order_number', 'total', 'tracking_link'],
      header: 'store_name',
    }
    const values = buildTemplateValues(rule, parsed.order, 'Zenith Online')
    expect(values.body).toEqual(['Anil', '#1001', '₹41,990.00', 'https://track.example/BD123'])
    expect(values.headerText).toBe('Zenith Online')
  })
})

describe('sanitizeRules', () => {
  it('keeps only known events, fields and a sane delay', () => {
    const rules = sanitizeRules(
      {
        order_placed: { enabled: true, templateName: 'thanks', language: 'en', body: ['customer_name', 'bogus'] },
        abandoned_cart: { enabled: true, templateName: 'cart', body: [], delayMinutes: 1 },
        not_an_event: { enabled: true },
      },
      'shopify',
    )
    expect(rules.order_placed?.body).toEqual(['customer_name'])
    expect(rules.abandoned_cart?.delayMinutes).toBe(15)
    expect(Object.keys(rules)).toEqual(['order_placed', 'abandoned_cart'])
  })

  it('switches a rule off when it has no template, and drops carts for WooCommerce', () => {
    const rules = sanitizeRules(
      { order_placed: { enabled: true, templateName: '' }, abandoned_cart: { enabled: true, templateName: 'cart' } },
      'woocommerce',
    )
    expect(rules.order_placed?.enabled).toBe(false)
    expect(rules.abandoned_cart).toBeUndefined()
  })
})
