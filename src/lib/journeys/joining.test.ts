import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sendEmail = vi.hoisted(() => vi.fn(async () => 'id'))
const engineSendTemplate = vi.hoisted(() => vi.fn(async () => ({ whatsapp_message_id: 'w' })))
vi.mock('@/lib/automations/meta-send', () => ({ engineSendTemplate }))
vi.mock('@/lib/email/resend', async (original) => ({ ...(await original<object>()), sendEmail }))
vi.mock('@/lib/features/features', () => ({ isFeatureEnabled: async () => true }))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ findOrCreateConversationRow: async () => ({ id: 'chat' }) }))

import { recordJourneyEmailEvent } from './events'
import { joinNewPeople, type JourneyRow, type StepRow } from './journeys'
import { parseSteps } from './plan'
import { sendStepTest } from './test-send'

type Row = Record<string, unknown>
let tables: Record<string, Row[]>

/** Just enough of a database: filters, single rows, updates, upserts. */
function fakeDb(): SupabaseClient {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])]
    let patch: Row | null = null
    const done = () => {
      if (patch) for (const r of rows) Object.assign(r, patch)
      return { data: rows, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q,
      order: () => q,
      limit: () => q,
      range: (a: number, b: number) => ((rows = rows.slice(a, b + 1)), q),
      eq: (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), q),
      is: (k: string, v: unknown) => ((rows = rows.filter((r) => (r[k] ?? null) === v)), q),
      in: (k: string, v: unknown[]) => ((rows = rows.filter((r) => v.includes(r[k]))), q),
      gte: (k: string, v: string) => ((rows = rows.filter((r) => String(r[k]) >= v)), q),
      update: (v: Row) => ((patch = v), q),
      upsert: async (v: Row[]) => (tables[table].push(...v), { error: null }),
      maybeSingle: async () => ({ data: done().data[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(done()).then(ok),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}

const TAG = '11111111-1111-4111-8111-111111111111'
const journey = (over: Partial<JourneyRow> = {}) =>
  ({
    id: 'j',
    account_id: 'a',
    audience: { type: 'tags', tagIds: [TAG] },
    started_at: '2026-12-20T10:00:00.000Z',
    send_hour: 10,
    time_zone: 'Asia/Kolkata',
    auto_join: true,
    ...over,
  }) as JourneyRow
const steps = parseSteps([{ channel: 'email', subject: 'Hi {{contact.first_name}}', body: 'Text' }]) as StepRow[]
const joined = () => tables.marketing_campaign_people.map((p) => p.contact_id)

beforeEach(() => {
  vi.clearAllMocks()
  tables = {
    contacts: [
      { id: 'old', account_id: 'a', created_at: '2026-01-01T00:00:00.000Z' },
      { id: 'new', account_id: 'a', created_at: '2026-12-22T00:00:00.000Z', phone: '919876543210', phone_normalized: '919876543210', name: 'Anu Raj' },
      { id: 'out', account_id: 'a', created_at: '2026-12-22T00:00:00.000Z' },
      { id: 'theirs', account_id: 'b', created_at: '2026-12-22T00:00:00.000Z' },
    ],
    contact_tags: ['old', 'new', 'out', 'theirs'].map((contact_id) => ({ contact_id, tag_id: TAG })),
    marketing_campaign_people: [{ campaign_id: 'j', contact_id: 'old', status: 'stopped' }],
    marketing_campaign_sends: [{ id: 's', email_id: 'e1', account_id: 'a', contact_id: 'new' }],
    tags: [],
    whatsapp_config: [{ id: 'w', account_id: 'a' }],
    message_templates: [{ account_id: 'a', name: 'welcome', language: 'en', status: 'APPROVED' }],
  }
})

describe('joining a running campaign', () => {
  it('takes in newly tagged contacts of this account, once', async () => {
    await joinNewPeople(fakeDb(), journey(), steps, new Set(['out']))
    expect(joined()).toEqual(['old', 'new'])
    await joinNewPeople(fakeDb(), journey(), steps, new Set(['out']))
    expect(joined()).toEqual(['old', 'new'])
  })

  it('with all contacts, takes in only those saved since the start', async () => {
    tables.marketing_campaign_people = []
    await joinNewPeople(fakeDb(), journey({ audience: { type: 'all', tagIds: [] } }), steps, new Set(['out']))
    expect(joined()).toEqual(['new'])
  })
})

describe('clicks', () => {
  const click = (url: string) =>
    recordJourneyEmailEvent(fakeDb(), {
      providerId: 'e1',
      kind: 'clicked',
      at: '2026-12-22T10:00:00.000Z',
      url,
      bounceType: null,
      bounceReason: null,
    })

  it('does not count the unsubscribe link', async () => {
    await click('https://crm.example.com/unsubscribe/c.abc')
    expect(tables.marketing_campaign_sends[0].clicked_at).toBeUndefined()
    expect(tables.marketing_campaign_sends[0].opened_at).toBeDefined()
    await click('https://example.com/offer')
    expect(tables.marketing_campaign_sends[0].clicked_at).toBe('2026-12-22T10:00:00.000Z')
  })
})

describe('test send', () => {
  const wa = parseSteps([
    { channel: 'whatsapp', template_name: 'welcome', template_language: 'en', template_params: ['{{contact.first_name}}'] },
  ])[0]
  const send = (step: typeof wa, to: string) =>
    sendStepTest(fakeDb(), { accountId: 'a', userId: 'u', step, to, sample: { name: 'Paul', company: 'Legal' } })

  it('sends WhatsApp only to a saved contact who has not opted out', async () => {
    await send(wa, '+91 98765 43210')
    expect(engineSendTemplate).toHaveBeenCalledWith(expect.objectContaining({ contactId: 'new', params: ['Anu'] }))
    await expect(send(wa, '+91 90000 00000')).rejects.toThrow(/Save it in Contacts/)
    tables.tags = [{ id: TAG, name: 'Opted out', account_id: 'a' }]
    await expect(send(wa, '+91 98765 43210')).rejects.toThrow(/opted out/)
    expect(engineSendTemplate).toHaveBeenCalledTimes(1)
  })

  it('refuses a template that is not approved', async () => {
    tables.message_templates[0].status = 'PENDING'
    await expect(send(wa, '+91 98765 43210')).rejects.toThrow(/not approved/)
  })

  it('refuses an unfinished message or a wrong address', async () => {
    await expect(send(parseSteps([{ channel: 'email' }])[0], 'a@b.com')).rejects.toThrow(/subject/)
    await expect(send(steps[0], 'nobody')).rejects.toThrow(/email address/)
    expect(sendEmail).not.toHaveBeenCalled()
  })
})
