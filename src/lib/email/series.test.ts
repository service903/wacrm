import { describe, expect, it } from 'vitest'

import {
  activationProblem,
  inWindow,
  nextStepFor,
  nextWindowTime,
  parseSeriesInput,
  stepDueAt,
  waitingPerStep,
  type SendWindow,
} from './series'

// Monday to Saturday, 10:00 to 11:00 India time (UTC+5:30).
const IST: SendWindow = { days: [1, 2, 3, 4, 5, 6], hour: 10, timeZone: 'Asia/Kolkata' }
// 10:00 IST is 04:30 UTC.
const at = (iso: string) => new Date(iso)

describe('nextWindowTime', () => {
  it('waits for 10:00 when it is earlier the same day', () => {
    // Tue 22 Dec 2026 08:00 IST
    expect(nextWindowTime(at('2026-12-22T02:30:00Z'), IST).toISOString()).toBe('2026-12-22T04:30:00.000Z')
  })

  it('sends at once inside the window', () => {
    // Tue 10:20 IST
    const now = at('2026-12-22T04:50:00Z')
    expect(nextWindowTime(now, IST).toISOString()).toBe(now.toISOString())
    expect(inWindow(now, IST)).toBe(true)
  })

  it('moves to the next day after the window', () => {
    // Tue 15:00 IST
    expect(nextWindowTime(at('2026-12-22T09:30:00Z'), IST).toISOString()).toBe('2026-12-23T04:30:00.000Z')
    expect(inWindow(at('2026-12-22T09:30:00Z'), IST)).toBe(false)
  })

  it('skips Sunday', () => {
    // Sat 26 Dec 2026 18:00 IST: next is Mon 28 Dec 10:00 IST
    expect(nextWindowTime(at('2026-12-26T12:30:00Z'), IST).toISOString()).toBe('2026-12-28T04:30:00.000Z')
  })

  it('treats 11:00 as outside the window', () => {
    expect(inWindow(at('2026-12-22T05:30:00Z'), IST)).toBe(false)
  })
})

describe('stepDueAt', () => {
  it('sends step 1 at the next window after joining', () => {
    // Joined Tue 22:00 IST
    expect(stepDueAt(at('2026-12-22T16:30:00Z'), 0, IST).toISOString()).toBe('2026-12-23T04:30:00.000Z')
  })

  it('waits whole calendar days, then the window', () => {
    // Sent Mon 28 Dec 10:05 IST; 7 days later is Mon 4 Jan 10:00 IST
    expect(stepDueAt(at('2026-12-28T04:35:00Z'), 7, IST).toISOString()).toBe('2027-01-04T04:30:00.000Z')
  })

  it('moves a wait that lands on Sunday to Monday', () => {
    // Sent Mon 28 Dec; 6 days later is Sun 3 Jan, so Mon 4 Jan
    expect(stepDueAt(at('2026-12-28T04:35:00Z'), 6, IST).toISOString()).toBe('2027-01-04T04:30:00.000Z')
  })

  it('uses the series time zone for the calendar day', () => {
    // 23:30 IST on Tue 22 Dec is still Tue in India (18:00 UTC). 1 day later: Wed 23 Dec.
    expect(stepDueAt(at('2026-12-22T18:00:00Z'), 1, IST).toISOString()).toBe('2026-12-23T04:30:00.000Z')
  })
})

describe('nextStepFor', () => {
  const steps = [
    { id: 'a', series_position: 1, series_delay_days: 0 },
    { id: 'b', series_position: 2, series_delay_days: 7 },
    { id: 'c', series_position: 3, series_delay_days: 7 },
  ]

  it('starts with step 1 from the joining time', () => {
    const r = nextStepFor(steps, new Set(), { joined_at: '2026-12-22T16:30:00Z', last_sent_at: null }, IST)
    expect(r.step?.id).toBe('a')
    expect(r.sent).toBe(0)
    expect(r.dueAt?.toISOString()).toBe('2026-12-23T04:30:00.000Z')
  })

  it('never repeats a step already had', () => {
    const r = nextStepFor(steps, new Set(['a', 'b']), { joined_at: '2026-12-01T00:00:00Z', last_sent_at: '2026-12-28T04:35:00Z' }, IST)
    expect(r.step?.id).toBe('c')
    expect(r.sent).toBe(2)
    expect(r.dueAt?.toISOString()).toBe('2027-01-04T04:30:00.000Z')
  })

  it('finds a step added in the middle later', () => {
    const r = nextStepFor(steps, new Set(['a', 'c']), { joined_at: '2026-12-01T00:00:00Z', last_sent_at: '2026-12-28T04:35:00Z' }, IST)
    expect(r.step?.id).toBe('b')
  })

  it('is finished when every step was had', () => {
    const r = nextStepFor(steps, new Set(['a', 'b', 'c']), { joined_at: '2026-12-01T00:00:00Z', last_sent_at: null }, IST)
    expect(r.step).toBeNull()
    expect(r.sent).toBe(3)
    expect(r.dueAt).toBeNull()
  })
})

describe('parseSeriesInput', () => {
  it('keeps valid days, hour and zone', () => {
    expect(parseSeriesInput({ send_days: [5, 1, 1, 9], send_hour: 9, time_zone: 'Asia/Dubai' })).toEqual({
      send_days: [1, 5],
      send_hour: 9,
      time_zone: 'Asia/Dubai',
    })
  })

  it('refuses no days, a bad hour or an unknown zone', () => {
    expect(() => parseSeriesInput({ send_days: [] })).toThrow()
    expect(() => parseSeriesInput({ send_hour: 24 })).toThrow()
    expect(() => parseSeriesInput({ time_zone: 'Mars/Base' })).toThrow()
  })
})

describe('activationProblem', () => {
  it('needs a list and ready emails', () => {
    expect(activationProblem({ list_id: null }, [{ subject: 'Hi', body: 'x' }])).toMatch(/mailing list/)
    expect(activationProblem({ list_id: 'l' }, [])).toMatch(/at least one/)
    expect(activationProblem({ list_id: 'l' }, [{ subject: 'Hi', body: 'x' }, { subject: '', body: 'x' }])).toMatch(/Email 2/)
    expect(activationProblem({ list_id: 'l' }, [{ subject: 'Hi', body: 'x' }])).toBeNull()
  })
})

describe('waitingPerStep', () => {
  it('counts people waiting for each email', () => {
    const steps = [{ id: 'a' }, { id: 'b' }]
    const counts = waitingPerStep(steps, [
      { steps_sent: 0, status: 'active' },
      { steps_sent: 1, status: 'active' },
      { steps_sent: 1, status: 'active' },
      { steps_sent: 2, status: 'completed' },
      { steps_sent: 0, status: 'stopped' },
    ])
    expect(counts).toEqual({ a: 1, b: 2 })
  })
})
