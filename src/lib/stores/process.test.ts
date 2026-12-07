import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  sends: [] as Row[],
  tags: [] as string[][],
  sendError: null as Error | null,
  ids: 0,
}))

/** Just enough of the Supabase query builder for process.ts. */
function fakeDb() {
  return {
    from(table: string) {
      h.tables[table] ??= []
      const filters: ((r: Row) => boolean)[] = []
      let op: 'select' | 'update' | 'upsert' = 'select'
      let patch: Row = {}
      let upsertRow: Row = {}
      let conflictKeys: string[] = []
      let ignoreDuplicates = false
      let limit: number | null = null

      const run = () => {
        const rows = h.tables[table]
        if (op === 'upsert') {
          const clash = rows.find((r) => conflictKeys.every((k) => r[k] === upsertRow[k]))
          if (clash) {
            if (!ignoreDuplicates) Object.assign(clash, upsertRow)
            return { data: ignoreDuplicates ? [] : [clash], error: null }
          }
          const row = { id: `row-${++h.ids}`, status: 'pending', run_at: null, ...structuredClone(upsertRow) }
          rows.push(row)
          return { data: [row], error: null }
        }
        const matched = rows.filter((r) => filters.every((f) => f(r)))
        if (op === 'update') {
          for (const r of matched) Object.assign(r, structuredClone(patch))
          return { data: matched.map((r) => ({ ...r })), error: null }
        }
        return { data: (limit === null ? matched : matched.slice(0, limit)).map((r) => ({ ...r })), error: null }
      }

      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
        not: (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), b),
        lte: (c: string, v: string) => (filters.push((r) => typeof r[c] === 'string' && (r[c] as string) <= v), b),
        order: () => b,
        limit: (n: number) => ((limit = n), b),
        update: (p: Row) => ((op = 'update'), (patch = p), b),
        upsert: (r: Row, o: { onConflict: string; ignoreDuplicates?: boolean }) => {
          op = 'upsert'
          upsertRow = r
          conflictKeys = o.onConflict.split(',')
          ignoreDuplicates = o.ignoreDuplicates === true
          return b
        },
        maybeSingle: async () => {
          const { data } = run()
          return { data: data?.[0] ?? null, error: null }
        },
        then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
          Promise.resolve(run()).then(resolve, reject),
      }
      return b
    },
  }
}

vi.mock('@/lib/automations/admin-client', () => ({ supabaseAdmin: () => fakeDb() }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: (s: string) => s.replace(/^enc:/, '') }))
vi.mock('@/lib/auth/account-access', () => ({
  getAccountAccessState: async () => 'active',
  isBlocked: (s: string) => s !== 'active',
}))
vi.mock('@/lib/api/v1/contacts', () => ({
  resolveAuditUserId: async () => 'owner-1',
  addContactTags: async (_db: unknown, _a: string, _u: string, _c: string, names: string[]) => {
    h.tags.push(names)
  },
}))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({
  resolveConversationByPhone: async (_db: unknown, _a: string, phone: string) => ({
    conversationId: `conv-${phone}`,
    contactId: `contact-${phone}`,
    contactCreated: true,
    conversationCreated: true,
  }),
}))
vi.mock('@/lib/whatsapp/send-message', () => ({
  sendMessageToConversation: async (_db: unknown, accountId: string, params: Row) => {
    if (h.sendError) throw h.sendError
    h.sends.push({ accountId, ...params })
    return { messageId: 'm1', whatsappMessageId: 'wamid.1' }
  },
}))

import { handleStoreWebhook, sendDueCartReminders } from './process'

const SECRET = 'shpss_test_secret_123'
const TOKEN = 'tok_aaaaaaaaaaaaaaaaaaaaaaaa'

function shop(overrides: Row = {}): Row {
  return {
    id: 'shop-1',
    account_id: 'acct-1',
    platform: 'shopify',
    name: 'Zenith Online',
    token: TOKEN,
    secret: `enc:${SECRET}`,
    enabled: true,
    country_code: '91',
    tag_name: null,
    rules: {
      order_placed: {
        enabled: true,
        templateName: 'order_thanks',
        language: 'en',
        body: ['first_name', 'order_number', 'total'],
      },
      abandoned_cart: {
        enabled: true,
        templateName: 'cart_reminder',
        language: 'en',
        body: ['first_name', 'checkout_link'],
        delayMinutes: 60,
      },
    },
    ...overrides,
  }
}

function deliver(topic: string, body: unknown, opts: { secret?: string; platform?: 'shopify' | 'woocommerce' } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  const platform = opts.platform ?? 'shopify'
  const sig = createHmac('sha256', opts.secret ?? SECRET).update(raw).digest('base64')
  const headers = new Headers(
    platform === 'shopify'
      ? { 'x-shopify-topic': topic, 'x-shopify-hmac-sha256': sig }
      : { 'x-wc-webhook-topic': topic, 'x-wc-webhook-signature': sig },
  )
  return handleStoreWebhook({ token: TOKEN, headers, rawBody: raw })
}

const order = {
  id: 9001,
  name: '#1042',
  total_price: '2999.00',
  currency: 'INR',
  checkout_token: 'chk-1',
  customer: { first_name: 'Priya', last_name: 'Menon', phone: '98470 55555' },
  line_items: [{ title: 'Mixer grinder', quantity: 1 }],
}

beforeEach(() => {
  h.tables = { store_connections: [shop()], store_events: [] }
  h.sends = []
  h.tags = []
  h.sendError = null
})

describe('handleStoreWebhook', () => {
  it('sends the chosen template for a new order, with the order details filled in', async () => {
    const res = await deliver('orders/create', order)
    expect(res.status).toBe(200)
    expect(h.sends).toHaveLength(1)
    expect(h.sends[0]).toMatchObject({
      accountId: 'acct-1',
      conversationId: 'conv-+919847055555',
      messageType: 'template',
      templateName: 'order_thanks',
      templateLanguage: 'en',
      templateParams: ['Priya', '#1042', '₹2,999.00'],
    })
    expect(h.tags).toEqual([['Shopify customer']])
    expect(h.tables.store_events[0]).toMatchObject({ status: 'sent', event: 'order_placed' })
  })

  it('sends once even when the shop delivers the same webhook again', async () => {
    await deliver('orders/create', order)
    await deliver('orders/create', order)
    expect(h.sends).toHaveLength(1)
    expect(h.tables.store_events).toHaveLength(1)
  })

  it('refuses a wrong signature and an unknown link', async () => {
    const bad = await deliver('orders/create', order, { secret: 'someone-else' })
    expect(bad.status).toBe(401)
    expect(h.sends).toHaveLength(0)

    const unknown = await handleStoreWebhook({ token: 'nope', headers: new Headers(), rawBody: '{}' })
    expect(unknown.status).toBe(404)
  })

  it('refuses everything until a Shopify signing secret is saved', async () => {
    h.tables.store_connections = [shop({ secret: null })]
    const res = await deliver('orders/create', order)
    expect(res.status).toBe(401)
    expect(h.sends).toHaveLength(0)
    expect(h.tables.store_connections[0].last_error).toMatch(/signing secret/i)
  })

  it('logs but does not send when the event has no message chosen', async () => {
    await deliver('orders/cancelled', order)
    expect(h.sends).toHaveLength(0)
    expect(h.tables.store_events[0]).toMatchObject({ event: 'order_cancelled', status: 'skipped' })
  })

  it('does nothing while the shop is paused', async () => {
    h.tables.store_connections = [shop({ enabled: false })]
    await deliver('orders/create', order)
    expect(h.sends).toHaveLength(0)
    expect(h.tables.store_events).toHaveLength(0)
  })

  it('records a failed send with the reason', async () => {
    h.sendError = new Error('Template not approved')
    await deliver('orders/create', order)
    expect(h.tables.store_events[0]).toMatchObject({ status: 'failed', detail: 'Template not approved' })
    expect(h.tables.store_connections[0].last_error).toBe('Template not approved')
  })

  it('answers the WooCommerce save ping without a signature', async () => {
    h.tables.store_connections = [shop({ platform: 'woocommerce' })]
    const res = await handleStoreWebhook({ token: TOKEN, headers: new Headers(), rawBody: 'webhook_id=7' })
    expect(res.status).toBe(200)
  })
})

describe('abandoned carts', () => {
  const checkout = {
    id: 55,
    token: 'chk-1',
    abandoned_checkout_url: 'https://zenith.example/recover/chk-1',
    total_price: '2999.00',
    currency: 'INR',
    phone: '9847055555',
    customer: { first_name: 'Priya' },
    completed_at: null,
  }

  it('waits, then sends the reminder once it is due', async () => {
    await deliver('checkouts/create', checkout)
    expect(h.sends).toHaveLength(0)
    const pending = h.tables.store_events[0]
    expect(pending).toMatchObject({ event: 'abandoned_cart', status: 'pending' })
    expect(typeof pending.run_at).toBe('string')

    expect(await sendDueCartReminders()).toBe(0) // not due yet

    pending.run_at = new Date(Date.now() - 1000).toISOString()
    expect(await sendDueCartReminders()).toBe(1)
    expect(h.sends[0]).toMatchObject({
      templateName: 'cart_reminder',
      templateParams: ['Priya', 'https://zenith.example/recover/chk-1'],
    })
    expect(await sendDueCartReminders()).toBe(0) // never twice
    expect(h.sends).toHaveLength(1)
  })

  it('cancels the reminder when the customer places the order', async () => {
    await deliver('checkouts/create', checkout)
    await deliver('orders/create', order) // order.checkout_token === 'chk-1'
    const cart = h.tables.store_events.find((e) => e.event === 'abandoned_cart')!
    expect(cart.status).toBe('skipped')
    cart.run_at = new Date(Date.now() - 1000).toISOString()
    await sendDueCartReminders()
    expect(h.sends.map((s) => s.templateName)).toEqual(['order_thanks'])
  })
})
