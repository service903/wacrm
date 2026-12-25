import { describe, expect, it } from 'vitest'

import { closedPeriod, DEFAULT_SETTINGS, parseSettings } from './rules'

// India is UTC+5:30. 2027-01-04 is a Monday.
const at = (local: string) => new Date(`${local}:00+05:30`)
const s = { ...DEFAULT_SETTINGS, holidays: [{ date: '2027-01-26', name: 'Republic Day' }] }

describe('closedPeriod', () => {
  it('is open from 10.00 until 5.30 on a working day', () => {
    expect(closedPeriod(at('2027-01-04T10:00'), s)).toBeNull()
    expect(closedPeriod(at('2027-01-04T17:29'), s)).toBeNull()
    expect(closedPeriod(at('2027-01-04T17:30'), s)).toBe('2027-01-05')
    expect(closedPeriod(at('2027-01-04T09:59'), s)).toBe('2027-01-04')
  })

  it('counts Saturday evening to Monday morning as one period', () => {
    const monday = '2027-01-11'
    expect(closedPeriod(at('2027-01-09T18:00'), s)).toBe(monday)
    expect(closedPeriod(at('2027-01-10T12:00'), s)).toBe(monday)
    expect(closedPeriod(at('2027-01-11T08:00'), s)).toBe(monday)
  })

  it('stays closed on a holiday', () => {
    expect(closedPeriod(at('2027-01-26T12:00'), s)).toBe('2027-01-27')
  })
})

describe('parseSettings', () => {
  const good = { ...DEFAULT_SETTINGS, message: 'Closed' }

  it('drops bad and repeated holidays', () => {
    const out = parseSettings({ ...good, holidays: [{ date: '2027-02-30' }, { date: 'x' }, { date: '2027-03-01' }, { date: '2027-03-01' }] })
    expect('settings' in out && out.settings.holidays.map((h) => h.date)).toEqual(['2027-03-01'])
  })

  it('refuses a closing time before opening, and an empty message', () => {
    expect(parseSettings({ ...good, end_time: '09:00' })).toHaveProperty('error')
    expect(parseSettings({ ...good, message: ' ' })).toHaveProperty('error')
  })
})
