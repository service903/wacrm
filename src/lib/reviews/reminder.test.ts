import { describe, expect, it } from 'vitest'

import { needsReminder } from './reviews'

const now = new Date('2026-12-25T06:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString()
const row = { sent_at: daysAgo(3.5), clicked_at: null, issue_at: null, reminded_at: null }

describe('review reminder', () => {
  it('goes once, three days later, to someone who did nothing', () => {
    expect(needsReminder(row, null, now)).toBe(true)
    expect(needsReminder(row, daysAgo(5), now)).toBe(true)
  })

  it('stays away from everyone else', () => {
    expect(needsReminder({ ...row, sent_at: daysAgo(2) }, null, now)).toBe(false)
    expect(needsReminder({ ...row, sent_at: daysAgo(10) }, null, now)).toBe(false)
    expect(needsReminder({ ...row, clicked_at: daysAgo(3) }, null, now)).toBe(false)
    expect(needsReminder({ ...row, issue_at: daysAgo(3) }, null, now)).toBe(false)
    expect(needsReminder({ ...row, reminded_at: daysAgo(0.1) }, null, now)).toBe(false)
    expect(needsReminder(row, daysAgo(1), now)).toBe(false)
  })
})
