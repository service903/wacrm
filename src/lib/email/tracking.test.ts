import { describe, expect, it } from 'vitest'

import { isTrackingEventType, parseTrackingEvent } from './tracking'

describe('parseTrackingEvent', () => {
  it('reads a click with its link and time', () => {
    expect(
      parseTrackingEvent({
        type: 'email.clicked',
        created_at: '2026-12-09T10:00:00.000Z',
        data: {
          email_id: 're_123',
          click: { link: 'https://example.com/offer', timestamp: '2026-12-09T10:00:05.000Z' },
        },
      }),
    ).toEqual({
      providerId: 're_123',
      kind: 'clicked',
      at: '2026-12-09T10:00:05.000Z',
      url: 'https://example.com/offer',
      bounceType: null,
      bounceReason: null,
    })
  })

  it('reads a bounce with its type and reason', () => {
    const e = parseTrackingEvent({
      type: 'email.bounced',
      created_at: '2026-12-09T10:00:00Z',
      data: { email_id: 're_9', bounce: { type: 'Permanent', subType: 'General', message: 'Mailbox does not exist' } },
    })
    expect(e).toMatchObject({ kind: 'bounced', bounceType: 'Permanent', bounceReason: 'Mailbox does not exist', url: null })
  })

  it('reads opens, deliveries and complaints', () => {
    for (const [type, kind] of [
      ['email.opened', 'opened'],
      ['email.delivered', 'delivered'],
      ['email.complained', 'complained'],
    ]) {
      expect(parseTrackingEvent({ type, data: { email_id: 'x' } })?.kind).toBe(kind)
    }
  })

  it('ignores other events, missing ids and unsafe links', () => {
    expect(isTrackingEventType('email.received')).toBe(false)
    expect(parseTrackingEvent({ type: 'email.received', data: { email_id: 'x' } })).toBeNull()
    expect(parseTrackingEvent({ type: 'email.opened', data: {} })).toBeNull()
    expect(parseTrackingEvent({ type: 'email.opened' })).toBeNull()
    expect(parseTrackingEvent({ type: 'email.clicked', data: { email_id: 'x', click: { link: 'javascript:alert(1)' } } })?.url).toBeNull()
    expect(parseTrackingEvent({ type: 'email.opened', created_at: 'not a date', data: { email_id: 'x' } })?.at).toBeNull()
  })
})
