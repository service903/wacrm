import { describe, expect, it } from 'vitest'

import { bookingConflict, parseAppointmentInput, slugify, templateValues, variableCount } from './appointments'
import { cleanWorkingHours, formatWhen, freeSlots, upcomingDates, zonedParts, zonedToUtc } from './time'

const IST = 'Asia/Kolkata'

describe('time zones', () => {
  it('converts India wall time to UTC and back', () => {
    expect(zonedToUtc('2026-12-10', '10:30', IST).toISOString()).toBe('2026-12-10T05:00:00.000Z')
    const p = zonedParts(new Date('2026-12-10T05:00:00Z'), IST)
    expect(p.date).toBe('2026-12-10')
    expect(p.time).toBe('10:30')
    expect(p.weekday).toBe('thu')
  })

  it('handles daylight saving zones', () => {
    // New York: EST (UTC-5) in winter, EDT (UTC-4) in summer
    expect(zonedToUtc('2026-01-15', '09:00', 'America/New_York').toISOString()).toBe('2026-01-15T14:00:00.000Z')
    expect(zonedToUtc('2026-07-15', '09:00', 'America/New_York').toISOString()).toBe('2026-07-15T13:00:00.000Z')
  })

  it('lists dates from today in the zone', () => {
    // 20:00 UTC on 9 Dec is already 10 Dec in India
    expect(upcomingDates(new Date('2026-12-09T20:00:00Z'), IST, 2)).toEqual(['2026-12-10', '2026-12-11'])
  })

  it('formats for messages', () => {
    expect(formatWhen('2026-12-10T05:00:00Z', IST)).toMatch(/10 Dec.*10:30/)
  })
})

describe('freeSlots', () => {
  const rules = {
    timezone: IST,
    slotMinutes: 30,
    bufferMinutes: 0,
    minNoticeHours: 0,
    maxDaysAhead: 3,
    workingHours: cleanWorkingHours({ thu: [['10:00', '12:00']], fri: [['10:00', '11:00']] }),
  }
  // Thu 10 Dec 2026, 08:00 IST
  const now = new Date('2026-12-10T02:30:00Z')

  it('offers slots inside working hours only', () => {
    const days = freeSlots(rules, [], now)
    expect(days.map((d) => d.date)).toEqual(['2026-12-10', '2026-12-11', '2026-12-12'])
    expect(days[0].slots).toHaveLength(4) // 10:00, 10:30, 11:00, 11:30
    expect(days[0].slots[0]).toBe('2026-12-10T04:30:00.000Z')
    expect(days[1].slots).toHaveLength(2)
    expect(days[2].slots).toHaveLength(0) // Saturday closed here
  })

  it('skips busy times, with the gap around them', () => {
    const busy = [{ start: '2026-12-10T05:00:00.000Z', end: '2026-12-10T05:30:00.000Z' }] // 10:30 to 11:00
    expect(freeSlots(rules, busy, now)[0].slots).toEqual(['2026-12-10T04:30:00.000Z', '2026-12-10T05:30:00.000Z', '2026-12-10T06:00:00.000Z'])
    const withGap = freeSlots({ ...rules, bufferMinutes: 15 }, busy, now)[0].slots
    expect(withGap).toEqual(['2026-12-10T06:00:00.000Z'])
  })

  it('respects minimum notice', () => {
    const late = new Date('2026-12-10T05:10:00Z') // 10:40 IST
    expect(freeSlots({ ...rules, minNoticeHours: 1 }, [], late)[0].slots).toEqual([])
    expect(freeSlots(rules, [], late)[0].slots).toEqual(['2026-12-10T05:30:00.000Z', '2026-12-10T06:00:00.000Z'])
  })

  it('can return a single date', () => {
    expect(freeSlots(rules, [], now, '2026-12-11')).toEqual([
      { date: '2026-12-11', slots: ['2026-12-11T04:30:00.000Z', '2026-12-11T05:00:00.000Z'] },
    ])
  })

  it('drops bad working hours', () => {
    expect(cleanWorkingHours({ mon: [['18:00', '09:00'], ['9am', '5pm'], ['09:00', '13:00']], tue: 'x' })).toEqual({ mon: [['09:00', '13:00']] })
  })
})

describe('appointment input', () => {
  it('requires a title and a valid time range', () => {
    expect(() => parseAppointmentInput({}, false)).toThrow(/title/)
    expect(() =>
      parseAppointmentInput({ title: 'x', starts_at: '2026-12-10T10:00:00Z', ends_at: '2026-12-10T09:00:00Z' }, false),
    ).toThrow(/after the start/)
    const ok = parseAppointmentInput(
      { title: '  Consult  ', starts_at: '2026-12-10T10:00:00Z', ends_at: '2026-12-10T10:30:00Z', meet_link: 'https://meet.google.com/abc' },
      false,
    )
    expect(ok.title).toBe('Consult')
  })

  it('rejects non https links and bad statuses', () => {
    expect(() => parseAppointmentInput({ meet_link: 'javascript:alert(1)' }, true)).toThrow(/https/)
    expect(() => parseAppointmentInput({ status: 'gone' }, true)).toThrow(/status/)
    expect(parseAppointmentInput({ status: 'no_show' }, true)).toEqual({ status: 'no_show' })
  })

  it('maps the double booking error', () => {
    expect(bookingConflict({ code: '23P01' })?.status).toBe(409)
    expect(bookingConflict({ code: '23505' })).toBeNull()
  })
})

describe('template values', () => {
  it('counts variables', () => {
    expect(variableCount('Hi {{1}}, see you {{2}} at {{3}}')).toBe(3)
    expect(variableCount('No variables')).toBe(0)
  })

  it('fills name, time, place, business in order', () => {
    const v = { name: 'Asha', when: 'Thu, 10 Dec, 10:30 am', place: '', business: 'Legalright' }
    expect(templateValues(4, v)).toEqual(['Asha', 'Thu, 10 Dec, 10:30 am', 'Legalright', 'Legalright'])
    expect(templateValues(1, { ...v, name: '' })).toEqual(['there'])
  })

  it('makes page addresses', () => {
    expect(slugify('Legalright Business Consultancy')).toBe('legalright-business-consultancy')
    expect(slugify('A&B')).toBe('a-b'.length >= 3 ? 'a-b' : 'book-a-b')
    expect(slugify('')).toBe('book-us')
  })
})
