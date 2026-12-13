import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: vi.fn() }))

import { validateInteractivePayload } from '@/lib/whatsapp/interactive'

import {
  aheadOf,
  bookedText,
  clock,
  closedText,
  estimateMinutes,
  indiaNow,
  nextToCall,
  normalizeQueueSettings,
  openSessions,
  parseQueueSettings,
  parseTokenReplyId,
  sessionLabel,
  tokenReplyId,
} from './tokens'

const settings = normalizeQueueSettings(null)
// 9 Dec 2026 is a Wednesday; times are India time.
const at = (hhmm: string, date = '2026-12-09') => indiaNow(new Date(`${date}T${hhmm}:00+05:30`))

describe('defaults', () => {
  it('matches the agreed clinic: one evening session, Sunday closed', () => {
    expect(settings.enabled).toBe(false)
    expect(settings.sessions).toEqual([{ key: 'evening', name: 'Evening', start: '17:00', end: '20:00' }])
    expect(settings.closed_days).toEqual([0])
    expect(settings.max_tokens).toBe(30)
    expect(settings.minutes_per_patient).toBe(10)
    expect(settings.alert_ahead).toBe(3)
  })
})

describe('time', () => {
  it('reads India time and prints a clock', () => {
    expect(at('17:05')).toEqual({ date: '2026-12-09', day: 3, minutes: 17 * 60 + 5 })
    expect(clock(18 * 60 + 10)).toBe('6:10 pm')
    expect(clock(9 * 60)).toBe('9 am')
    expect(clock(12 * 60)).toBe('12 pm')
  })
})

describe('openSessions', () => {
  it('opens 12 hours before and closes at the end', () => {
    expect(openSessions(settings, at('04:59'))).toEqual([])
    expect(openSessions(settings, at('05:00')).map((o) => o.label)).toEqual(['Today evening (5 pm to 8 pm)'])
    expect(openSessions(settings, at('19:59'))).toHaveLength(1)
    expect(openSessions(settings, at('20:00'))).toEqual([])
  })
  it('is closed on Sunday', () => {
    expect(openSessions(settings, at('10:00', '2026-12-13'))).toEqual([])
    expect(closedText(settings)).toContain('Closed on Sunday')
  })
})

describe('queue', () => {
  const tokens = [
    { id: 'a', token_no: 1, status: 'done' as const },
    { id: 'b', token_no: 2, status: 'called' as const },
    { id: 'c', token_no: 3, status: 'booked' as const },
    { id: 'd', token_no: 4, status: 'arrived' as const },
    { id: 'e', token_no: 5, status: 'booked' as const },
    { id: 'f', token_no: 6, status: 'cancelled' as const },
  ]
  it('calls the first patient at the clinic before an absent earlier one', () => {
    expect(nextToCall(tokens)?.token_no).toBe(4)
    expect(nextToCall(tokens.map((t) => (t.status === 'arrived' ? { ...t, status: 'booked' as const } : t)))?.token_no).toBe(3)
    expect(nextToCall([{ token_no: 1, status: 'done' as const }])).toBeNull()
  })
  it('counts who is ahead, including the patient with the doctor', () => {
    expect(aheadOf(tokens, 'c')).toBe(1)
    expect(aheadOf(tokens, 'e')).toBe(3)
  })
  it('estimates from the session start, or from now once it has started', () => {
    const s = settings.sessions[0]
    expect(clock(estimateMinutes(settings, '2026-12-09', s, 7, at('09:00')))).toBe('6:10 pm')
    expect(clock(estimateMinutes(settings, '2026-12-09', s, 2, at('18:31')))).toBe('6:55 pm')
  })
})

describe('messages and ids', () => {
  it('round trips reply ids', () => {
    expect(parseTokenReplyId(tokenReplyId.book('2026-12-09', 'evening'))).toEqual({ action: 'book', date: '2026-12-09', key: 'evening' })
    const id = '11111111-1111-4111-8111-111111111111'
    expect(parseTokenReplyId(tokenReplyId.cancel(id))).toEqual({ action: 'cancel', tokenId: id })
    expect(parseTokenReplyId('tk:b:bad')).toBeNull()
    expect(parseTokenReplyId('qt:a:x')).toBeNull()
  })
  it('writes the booking message and a valid button', () => {
    const text = bookedText({ name: 'Anjali Menon', token: 8, label: 'Today evening (5 pm to 8 pm)', estimate: 18 * 60 + 10, ahead: 7, alertAhead: 3, already: false })
    expect(text).toContain('Hi Anjali, your token number is\n*8*')
    expect(text).toContain('📅 Today evening (5 pm to 8 pm)')
    expect(text).toContain('👥 7 patients are ahead of you')
    expect(text).toContain('about *6:10 pm*')
    const p = { kind: 'buttons' as const, body: text, buttons: [{ id: tokenReplyId.cancel('11111111-1111-4111-8111-111111111111'), title: 'Cancel token' }] }
    expect(validateInteractivePayload(p)).toEqual({ ok: true })
    const s = settings.sessions[0]
    expect(sessionLabel('2026-12-10', s, at('10:00')).short.length).toBeLessThanOrEqual(20)
  })
})

describe('parseQueueSettings', () => {
  const ok = { enabled: true, sessions: [{ name: 'Evening', start: '17:00', end: '20:00' }], closed_days: [0], max_tokens: 30, minutes_per_patient: 10, alert_ahead: 3, opens_hours_before: 12, keywords: 'book, token' }
  it('accepts a sensible clinic', () => {
    const r = parseQueueSettings(ok)
    expect('error' in r).toBe(false)
  })
  it('refuses overlapping sessions and every day closed', () => {
    expect('error' in parseQueueSettings({ ...ok, sessions: [{ name: 'A', start: '09:00', end: '13:00' }, { name: 'B', start: '12:00', end: '14:00' }] })).toBe(true)
    expect('error' in parseQueueSettings({ ...ok, closed_days: [0, 1, 2, 3, 4, 5, 6] })).toBe(true)
  })
})

describe('keywords', () => {
  it('matches loosely', async () => {
    const { matchesKeyword } = await import('./tokens')
    expect(matchesKeyword(' Book! ', ['book', 'token'])).toBe(true)
    expect(matchesKeyword('book an appointment', ['book'])).toBe(false)
  })
})

describe('the patient with the doctor', () => {
  it('is never counted as ahead of themselves', () => {
    const tokens = [
      { id: 'a', token_no: 1, status: 'called' as const },
      { id: 'b', token_no: 2, status: 'booked' as const },
    ]
    expect(aheadOf(tokens, 'a')).toBe(0)
    expect(aheadOf(tokens, 'b')).toBe(1)
  })
  it('explains why a called token cannot be cancelled', async () => {
    const { notCancellableText } = await import('./tokens')
    expect(notCancellableText(1, 'called')).toContain('already been called in')
  })
})
