import { beforeEach, describe, expect, it, vi } from 'vitest'

const createPaymentRequest = vi.fn()
const loadPaymentSettings = vi.fn()
vi.mock('@/lib/payments/create-request', () => ({
  createPaymentRequest: (...a: unknown[]) => createPaymentRequest(...a),
  loadPaymentSettings: (...a: unknown[]) => loadPaymentSettings(...a),
}))

import { sendInvoicePayRequest } from './reminders'

function fakeDb() {
  const updates: unknown[] = []
  const db = {
    from: () => ({
      update: (patch: unknown) => {
        updates.push(patch)
        return { eq: async () => ({ error: null }) }
      },
    }),
  }
  return { db: db as never, updates }
}

const inv = { id: 'inv-1', account_id: 'acc-1', number: 'INV/26-27/0006', total: 300000 }

describe('sendInvoicePayRequest', () => {
  beforeEach(() => {
    createPaymentRequest.mockReset()
    loadPaymentSettings.mockReset()
  })

  it('does nothing when WhatsApp payments are not set up', async () => {
    loadPaymentSettings.mockResolvedValue(null)
    const { db } = fakeDb()
    expect(await sendInvoicePayRequest(db, inv, 'conv-1', 'body', null)).toBe(false)
    expect(createPaymentRequest).not.toHaveBeenCalled()
  })

  it('sends one line for the invoice total and links the request', async () => {
    loadPaymentSettings.mockResolvedValue({ gateway: 'upi', configuration_name: 'x', goods_type: 'digital-goods' })
    createPaymentRequest.mockResolvedValue({ id: 'pay-1' })
    const { db, updates } = fakeDb()
    expect(await sendInvoicePayRequest(db, inv, 'conv-1', 'Please pay', 'user-1')).toBe(true)
    const args = createPaymentRequest.mock.calls[0][2]
    expect(args.items).toEqual([{ name: 'Invoice INV/26-27/0006', amount: 300000, quantity: 1 }])
    expect(args.note).toBe('Please pay')
    expect(updates).toEqual([{ invoice_id: 'inv-1' }])
  })

  it('skips amounts over the UPI limit', async () => {
    loadPaymentSettings.mockResolvedValue({ gateway: 'upi', configuration_name: 'x', goods_type: 'digital-goods' })
    const { db } = fakeDb()
    expect(await sendInvoicePayRequest(db, { ...inv, total: 6_00_000_00 }, 'conv-1', 'b', null)).toBe(false)
  })
})
