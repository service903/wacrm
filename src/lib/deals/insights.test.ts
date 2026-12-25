import { describe, expect, it } from 'vitest'

import { buildReport, heatOf, idleDays, lastActivity, leadScore, periodStart, winRate } from './insights'

const NOW = Date.parse('2026-12-25T12:00:00Z')

describe('activity', () => {
  it('takes the newer of the deal and the chat', () => {
    const at = lastActivity('2026-12-01T12:00:00Z', '2026-12-20T12:00:00Z')
    expect(idleDays(at, NOW)).toBe(5)
    expect(idleDays(lastActivity('2026-12-01T12:00:00Z', null), NOW)).toBe(24)
    expect(idleDays(lastActivity(null, null), NOW)).toBe(0)
  })
})

describe('leadScore', () => {
  it('rates a fresh, advanced deal hot', () => {
    const score = leadScore(
      { lastInboundAt: '2026-12-24T12:00:00Z', stageProgress: 1, expectedCloseDate: '2026-12-31', value: 100, assigned: true, idle: 0 },
      NOW,
    )
    expect(score).toBe(100)
    expect(heatOf(score)).toBe('hot')
  })

  it('rates a silent new deal cold', () => {
    const score = leadScore({ stageProgress: 0, expectedCloseDate: '2026-12-01', value: 0, assigned: false, idle: 30 }, NOW)
    expect(score).toBe(0)
    expect(heatOf(score)).toBe('cold')
  })

  it('counts an older message for less', () => {
    const base = { stageProgress: 0.5, value: 10, assigned: true, idle: 2 }
    expect(leadScore({ ...base, lastInboundAt: '2026-12-20T12:00:00Z' }, NOW)).toBe(55)
    expect(heatOf(55)).toBe('warm')
  })
})

describe('report', () => {
  const deals = [
    { status: 'won', value: 100, assigned_to: 'a', source: 'ad', closed_at: '2026-12-10T00:00:00Z' },
    { status: 'lost', value: '50', assigned_to: 'a', source: null, lost_reason: 'price', closed_at: '2026-12-11T00:00:00Z' },
    { status: 'won', value: 500, assigned_to: 'b', source: 'ad', closed_at: '2026-01-10T00:00:00Z' },
    { status: 'open', value: 900, assigned_to: 'b' },
  ]

  it('totals closed deals and groups them', () => {
    const r = buildReport(deals, 0)
    expect(r.total).toEqual({ won: 2, lost: 1, wonValue: 600, lostValue: 50 })
    expect(winRate(r.total)).toBe(67)
    expect(r.bySalesperson.map((x) => x.key)).toEqual(['b', 'a'])
    expect(r.bySource.map((x) => x.key)).toEqual(['ad', ''])
    expect(r.byReason).toEqual([{ key: 'price', won: 0, lost: 1, wonValue: 0, lostValue: 50 }])
  })

  it('keeps to the period', () => {
    const since = periodStart('month', new Date(NOW))
    expect(buildReport(deals, since).total.won).toBe(1)
    expect(periodStart('all', new Date(NOW))).toBe(0)
    expect(winRate(buildReport([], 0).total)).toBeNull()
  })
})
