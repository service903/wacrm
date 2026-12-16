import { describe, expect, it } from 'vitest'
import {
  cleanOfficeDays,
  DEFAULT_OFFICE_HOURS,
  isWithinOfficeHours,
  shortTime,
  timeToMinutes,
} from './office-hours'

// India is UTC+5:30, so 10:00 IST = 04:30 UTC and 17:30 IST = 12:00 UTC.
const at = (iso: string) => new Date(iso)

describe('isWithinOfficeHours (Mon to Sat, 10:00 to 17:30 India)', () => {
  const h = DEFAULT_OFFICE_HOURS
  it('inside on a weekday', () => {
    expect(isWithinOfficeHours(at('2026-12-16T06:00:00Z'), h)).toBe(true) // Wed 11:30 IST
  })
  it('opens at 10:00 and closes at 17:30', () => {
    expect(isWithinOfficeHours(at('2026-12-16T04:29:00Z'), h)).toBe(false) // 09:59
    expect(isWithinOfficeHours(at('2026-12-16T04:30:00Z'), h)).toBe(true) // 10:00
    expect(isWithinOfficeHours(at('2026-12-16T11:59:00Z'), h)).toBe(true) // 17:29
    expect(isWithinOfficeHours(at('2026-12-16T12:00:00Z'), h)).toBe(false) // 17:30
  })
  it('outside at night and on Sunday', () => {
    expect(isWithinOfficeHours(at('2026-12-16T16:00:00Z'), h)).toBe(false) // Wed 21:30
    expect(isWithinOfficeHours(at('2026-12-20T06:00:00Z'), h)).toBe(false) // Sun 11:30
  })
  it('Saturday counts as an office day', () => {
    expect(isWithinOfficeHours(at('2026-12-19T06:00:00Z'), h)).toBe(true)
  })
  it('uses the office time zone, not UTC', () => {
    // Tue 23:00 UTC is already Wed 04:30 in India: outside hours.
    expect(isWithinOfficeHours(at('2026-12-15T23:00:00Z'), h)).toBe(false)
  })
  it('a broken setting never blocks replies', () => {
    const now = at('2026-12-16T06:00:00Z')
    expect(isWithinOfficeHours(now, { ...h, start: '18:00', end: '10:00' })).toBe(false)
    expect(isWithinOfficeHours(now, { ...h, start: 'x', end: '17:30' })).toBe(false)
    expect(isWithinOfficeHours(now, { ...h, timezone: 'Not/AZone' })).toBe(false)
    expect(isWithinOfficeHours(now, { ...h, days: [] })).toBe(false)
  })
})

describe('helpers', () => {
  it('parses and shortens times', () => {
    expect(timeToMinutes('17:30')).toBe(1050)
    expect(timeToMinutes('10:00:00')).toBe(600)
    expect(timeToMinutes('24:00')).toBeNull()
    expect(shortTime('10:00:00', '09:00')).toBe('10:00')
    expect(shortTime(null, '09:00')).toBe('09:00')
  })
  it('cleans weekday lists', () => {
    expect(cleanOfficeDays([6, 1, 1, 9, '2', 0])).toEqual([1, 2, 6])
    expect(cleanOfficeDays('mon')).toEqual([])
  })
})
