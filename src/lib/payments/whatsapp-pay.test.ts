import { describe, expect, it } from 'vitest'

import {
  buildOrderDetailsInteractive,
  formatRupees,
  newReferenceId,
  parsePaymentStatus,
  rupeesToPaise,
  validatePaymentPayload,
  type InteractivePaymentPayload,
} from './whatsapp-pay'
import { validateInteractivePayload } from '@/lib/whatsapp/interactive'

const base: InteractivePaymentPayload = {
  kind: 'payment',
  body: 'Please pay',
  reference_id: 'LRABC123',
  gateway: 'razorpay',
  configuration_name: 'legalright-pay',
  goods_type: 'digital-goods',
  items: [
    { name: 'Registration', amount: 150000, quantity: 1 },
    { name: 'Stamp paper', amount: 5000, quantity: 2 },
  ],
  total: 160000,
}

describe('money', () => {
  it('parses rupees into paise', () => {
    expect(rupeesToPaise('1,250.50')).toBe(125050)
    expect(rupeesToPaise('₹ 99')).toBe(9900)
    expect(rupeesToPaise('Rs. 10.5')).toBe(1050)
    expect(rupeesToPaise(42)).toBe(4200)
    expect(rupeesToPaise('0')).toBeNull()
    expect(rupeesToPaise('1.234')).toBeNull()
    expect(rupeesToPaise('-5')).toBeNull()
    expect(rupeesToPaise('abc')).toBeNull()
  })
  it('formats Indian style', () => {
    expect(formatRupees(150000)).toBe('₹1,500')
    expect(formatRupees(12345678)).toBe('₹1,23,456.78')
  })
  it('makes short safe references', () => {
    const ref = newReferenceId(1_700_000_000_000)
    expect(ref).toMatch(/^LR[A-Z0-9]+$/)
    expect(ref.length).toBeLessThanOrEqual(35)
  })
})

describe('validatePaymentPayload', () => {
  it('accepts a correct request', () => {
    expect(validatePaymentPayload(base)).toBeNull()
    expect(validateInteractivePayload(base)).toEqual({ ok: true })
  })
  it('rejects a wrong total, empty items and huge amounts', () => {
    expect(validatePaymentPayload({ ...base, total: 1 })).toMatch(/total/)
    expect(validatePaymentPayload({ ...base, items: [] })).toMatch(/item/)
    expect(
      validatePaymentPayload({
        ...base,
        items: [{ name: 'x', amount: 6_00_000_00, quantity: 1 }],
        total: 6_00_000_00,
      }),
    ).toMatch(/5,00,000/)
    expect(validatePaymentPayload({ ...base, configuration_name: '' })).toMatch(/configuration/)
  })
})

describe('buildOrderDetailsInteractive', () => {
  it('uses payment_settings for a gateway', () => {
    const i = buildOrderDetailsInteractive(base) as {
      type: string
      action: { name: string; parameters: Record<string, unknown> }
    }
    expect(i.type).toBe('order_details')
    expect(i.action.name).toBe('review_and_pay')
    const p = i.action.parameters
    expect(p.total_amount).toEqual({ value: 160000, offset: 100 })
    expect(p.payment_settings).toEqual([
      { type: 'payment_gateway', payment_gateway: { type: 'razorpay', configuration_name: 'legalright-pay' } },
    ])
    const order = p.order as { items: Array<{ amount: unknown; quantity: number }>; subtotal: unknown }
    expect(order.items[1]).toMatchObject({ amount: { value: 5000, offset: 100 }, quantity: 2 })
    expect(order.subtotal).toEqual({ value: 160000, offset: 100 })
  })
  it('uses payment_configuration for a plain UPI ID', () => {
    const i = buildOrderDetailsInteractive({ ...base, gateway: 'upi' }) as {
      action: { parameters: Record<string, unknown> }
    }
    expect(i.action.parameters.payment_type).toBe('upi')
    expect(i.action.parameters.payment_configuration).toBe('legalright-pay')
    expect(i.action.parameters.payment_settings).toBeUndefined()
  })
})

describe('parsePaymentStatus', () => {
  it('reads a captured payment', () => {
    expect(
      parsePaymentStatus({
        id: 'x',
        type: 'payment',
        status: 'captured',
        payment: {
          reference_id: 'LRABC123',
          amount: { value: 160000, offset: 100 },
          transaction: { id: 'order_1', pg_transaction_id: 'pay_1', status: 'success', method: { type: 'upi' } },
        },
      }),
    ).toEqual({
      referenceId: 'LRABC123',
      status: 'paid',
      amount: 160000,
      transactionId: 'pay_1',
      method: 'upi',
      error: null,
    })
  })
  it('reads a failed attempt and ignores message statuses', () => {
    expect(
      parsePaymentStatus({
        type: 'payment',
        status: 'pending',
        payment: { reference_id: 'R1', transaction: { status: 'failed', error: { code: 'X', reason: 'incorrect_pin' } } },
      }),
    ).toMatchObject({ status: 'failed', error: 'incorrect_pin' })
    expect(parsePaymentStatus({ id: 'wamid', status: 'read' })).toBeNull()
    expect(parsePaymentStatus(null)).toBeNull()
  })
})
