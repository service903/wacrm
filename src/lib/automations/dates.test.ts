import { describe, expect, it } from 'vitest'

import { addDays, dayAndMonth, fallsOn, parseContactDate } from './dates'

describe('parseContactDate', () => {
  it('reads the usual ways of writing a date', () => {
    const want = { year: 1990, month: 3, day: 12 }
    for (const text of ['1990-03-12', '12-03-1990', '12/03/1990', '12.3.1990', '12 March 1990', '12-Mar-1990']) {
      expect(parseContactDate(text), text).toEqual(want)
    }
    expect(parseContactDate('12/03')).toEqual({ year: undefined, month: 3, day: 12 })
    expect(parseContactDate(' 5 sept ')).toEqual({ year: undefined, month: 9, day: 5 })
  })

  it('refuses what is not a date', () => {
    for (const text of ['', 'soon', '31-02-2026', '12-13', '2026', null]) {
      expect(parseContactDate(text), String(text)).toBeNull()
    }
  })
})

describe('fallsOn', () => {
  it('repeats every year unless asked for once', () => {
    const date = parseContactDate('12-03-1990')!
    expect(fallsOn(date, '2026-03-12', false)).toBe(true)
    expect(fallsOn(date, '2026-03-12', true)).toBe(false)
    expect(fallsOn(parseContactDate('12-03-2026')!, '2026-03-12', true)).toBe(true)
  })

  it('keeps 29 February on the 28th in other years', () => {
    const leap = parseContactDate('29-02')!
    expect(fallsOn(leap, '2026-02-28', false)).toBe(true)
    expect(fallsOn(leap, '2028-02-28', false)).toBe(false)
    expect(fallsOn(leap, '2028-02-29', false)).toBe(true)
  })

  it('counts days ahead across a month end', () => {
    expect(addDays('2026-12-25', 7)).toBe('2027-01-01')
    expect(dayAndMonth('2027-01-01')).toBe('1 January')
  })
})
