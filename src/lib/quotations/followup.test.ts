import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ push: vi.fn(), whatsapp: vi.fn(), blocked: false }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/notifications/web-push', () => ({ sendPushToAccount: h.push }))
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: h.whatsapp }))
vi.mock('@/lib/auth/account-access', () => ({ getAccountAccessState: async () => ({}), isBlocked: () => h.blocked }))

import { followupDue, followupText, parseFollowupDays, runQuotationFollowups } from './followup'

const NOON = new Date('2026-12-24T06:30:00Z') // 12:00 in India
const sent = (day: string) => `${day}T08:00:00Z`

describe('followupDue', () => {
  const q = (sentAt: (string | null)[], valid_until = '2027-01-10') => ({ sentAt, valid_until })
  it('is due exactly N days after it was last sent', () => {
    expect(followupDue(q([sent('2026-12-21')]), 3, '2026-12-24')).toBe('follow_up')
    expect(followupDue(q([sent('2026-12-20')]), 3, '2026-12-24')).toBeNull()
    expect(followupDue(q([sent('2026-12-10'), sent('2026-12-21')]), 3, '2026-12-24')).toBe('follow_up')
  })
  it('counts days in India', () => {
    expect(followupDue(q(['2026-12-20T20:00:00Z']), 3, '2026-12-24')).toBe('follow_up')
  })
  it('warns the day before it expires', () => {
    expect(followupDue(q([sent('2026-12-10')], '2026-12-25'), 3, '2026-12-24')).toBe('expiring')
    expect(followupDue(q([sent('2026-12-24')], '2026-12-25'), 3, '2026-12-24')).toBeNull()
  })
  it('is quiet when never sent, or switched off', () => {
    expect(followupDue(q([null], '2026-12-25'), 3, '2026-12-24')).toBeNull()
    expect(followupDue(q([sent('2026-12-24')]), 0, '2026-12-24')).toBeNull()
  })
})

it('reads the setting', () => {
  expect(parseFollowupDays('0')).toBe(0)
  expect(parseFollowupDays(5)).toBe(5)
  for (const bad of ['', 'x', -1, 61, 1.5, null]) expect(parseFollowupDays(bad)).toBeNull()
})

it('writes a clear message', () => {
  const q = { number: 'QT/26-27/0004', customer_name: 'Tino Jose', total: 490000 }
  expect(followupText('follow_up', q, 3)).toEqual({
    title: 'Follow up with Tino Jose',
    body: 'Quotation QT/26-27/0004 for ₹4,900.00 was sent 3 days ago and is not accepted yet.',
  })
})

describe('runQuotationFollowups', () => {
  const row = {
    id: 'q1', account_id: 'a1', number: 'QT/1', customer_name: 'Tino', total: 100, valid_until: '2027-01-10',
    sent_at: sent('2026-12-21'), emailed_at: null, contact_id: 'c1', created_by: 'u1', followup_checked_on: null as string | null,
  }
  function fake(opts: { days?: number; members?: string[]; missing?: boolean } = {}) {
    const quote = { ...row }
    const inserted: Record<string, unknown>[] = []
    const db = {
      from(table: string) {
        let patch: Record<string, unknown> | null = null
        const answer = () => {
          if (table === 'quotations') {
            if (opts.missing) return { data: null, error: { message: 'no column' } }
            const open = quote.followup_checked_on === null
            if (patch && open) Object.assign(quote, patch)
            return { data: open ? [{ ...quote }] : [], error: null }
          }
          if (table === 'invoice_settings') return { data: [{ account_id: 'a1', quote_followup_days: opts.days ?? 3 }], error: null }
          if (table === 'profiles') return { data: (opts.members ?? ['u1', 'u2']).map((user_id) => ({ user_id })), error: null }
          return { data: [], error: null }
        }
        const q: Record<string, unknown> = {}
        for (const k of ['select', 'eq', 'gte', 'or', 'order', 'limit', 'in']) q[k] = () => q
        q.update = (p: Record<string, unknown>) => ((patch = p), q)
        q.insert = async (rows: Record<string, unknown>[]) => (inserted.push(...rows), { error: null })
        q.then = (ok: (v: unknown) => unknown) => Promise.resolve(answer()).then(ok)
        return q
      },
    }
    return { db: db as never, inserted }
  }
  beforeEach(() => {
    h.push.mockClear()
    h.blocked = false
  })

  it('reminds the maker once a day, and never writes to the customer', async () => {
    const f = fake()
    expect(await runQuotationFollowups(f.db, NOON)).toBe(1)
    expect(await runQuotationFollowups(f.db, NOON)).toBe(0)
    expect(f.inserted).toHaveLength(1)
    expect(f.inserted[0]).toMatchObject({ user_id: 'u1', type: 'quotation_followup', quotation_id: 'q1' })
    expect(h.push).toHaveBeenCalledTimes(1)
    expect(h.whatsapp).not.toHaveBeenCalled()
  })
  it('reminds everyone when the maker has left', async () => {
    const f = fake({ members: ['u2', 'u3'] })
    await runQuotationFollowups(f.db, NOON)
    expect(f.inserted.map((i) => i.user_id)).toEqual(['u2', 'u3'])
  })
  it('does nothing at night, when off, when paused, or before the migration', async () => {
    expect(await runQuotationFollowups(fake().db, new Date('2026-12-24T18:30:00Z'))).toBe(0)
    expect(await runQuotationFollowups(fake({ days: 0 }).db, NOON)).toBe(0)
    expect(await runQuotationFollowups(fake({ missing: true }).db, NOON)).toBe(0)
    h.blocked = true
    expect(await runQuotationFollowups(fake().db, NOON)).toBe(0)
  })
})
