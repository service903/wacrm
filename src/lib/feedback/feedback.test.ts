import { describe, expect, it } from 'vitest'
import { parseAnswer, shouldAsk } from './feedback'

const now = new Date('2027-02-01T00:00:00Z')
const old = '2026-12-01T00:00:00Z'
const row = { submitted_at: null, later_count: 0, ask_after: null }

describe('shouldAsk', () => {
  it('waits 30 days from account creation', () => {
    expect(shouldAsk('2027-01-04T00:00:00Z', null, now)).toBe(false)
    expect(shouldAsk('2027-01-02T00:00:00Z', null, now)).toBe(true)
  })
  it('never asks again after an answer or three laters', () => {
    expect(shouldAsk(old, { ...row, submitted_at: old }, now)).toBe(false)
    expect(shouldAsk(old, { ...row, later_count: 3 }, now)).toBe(false)
  })
  it('respects the wait after Later', () => {
    expect(shouldAsk(old, { ...row, later_count: 1, ask_after: '2027-02-05T00:00:00Z' }, now)).toBe(false)
    expect(shouldAsk(old, { ...row, later_count: 1, ask_after: '2027-01-30T00:00:00Z' }, now)).toBe(true)
  })
})

describe('parseAnswer', () => {
  it('needs rating, ease and willingness to pay', () => {
    expect(parseAnswer({ rating: 5, ease: 'easy' })).toBeNull()
    expect(parseAnswer({ rating: 6, ease: 'easy', wouldPay: 'yes' })).toBeNull()
    expect(parseAnswer({ rating: 4, ease: 'easy', wouldPay: 'maybe', liked: '  Inbox ' })).toEqual({
      rating: 4, ease: 'easy', would_pay: 'maybe', liked: 'Inbox', improve: null, can_quote: false,
    })
  })
})
