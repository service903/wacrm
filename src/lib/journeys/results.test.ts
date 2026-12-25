import { describe, expect, it } from 'vitest'

import { stepResults, type SendRecord } from './results'

const send = (over: Partial<SendRecord>): SendRecord => ({
  step_id: 's1',
  contact_id: 'c1',
  channel: 'whatsapp',
  status: 'sent',
  error: null,
  message_id: 'm1',
  sent_at: '2026-12-01T10:00:00Z',
  ...over,
})
const at = (iso: string) => Date.parse(iso)

describe('stepResults', () => {
  it('counts delivery and reading from the WhatsApp message', () => {
    const r = stepResults(
      [send({}), send({ contact_id: 'c2', message_id: 'm2' })],
      new Map([
        ['m1', { status: 'read', error: null }],
        ['m2', { status: 'delivered', error: null }],
      ]),
      new Map(),
    )
    expect(r.s1).toMatchObject({ sent: 2, delivered: 2, read: 1, not_sent: 0 })
  })

  it('moves a later delivery failure to not sent, with the reason', () => {
    const r = stepResults([send({})], new Map([['m1', { status: 'failed', error: 'Marketing limit' }]]), new Map())
    expect(r.s1).toMatchObject({ sent: 0, not_sent: 1, reason: 'Marketing limit' })
  })

  it('gives a reply to the message before it, once, within seven days', () => {
    const sends = [send({}), send({ step_id: 's2', message_id: 'm2', sent_at: '2026-12-04T10:00:00Z' })]
    const r = stepResults(
      sends,
      new Map(),
      new Map([['c1', [at('2026-12-04T11:00:00Z'), at('2026-12-05T11:00:00Z'), at('2026-12-30T11:00:00Z')]]]),
    )
    expect(r.s1.replied).toBe(0)
    expect(r.s2.replied).toBe(1)
  })

  it('counts email opens and clicks, and a bounce as not sent', () => {
    const email = { channel: 'email' as const, message_id: null }
    const r = stepResults(
      [
        send({ ...email, clicked_at: '2026-12-01T11:00:00Z' }),
        send({ ...email, contact_id: 'c2', delivered_at: '2026-12-01T10:01:00Z' }),
        send({ ...email, contact_id: 'c3', bounced_at: '2026-12-01T10:01:00Z' }),
      ],
      new Map(),
      new Map(),
    )
    expect(r.s1).toMatchObject({ sent: 2, delivered: 2, opened: 1, clicked: 1, not_sent: 1 })
  })
})
