import { describe, expect, it } from 'vitest'

import { ABSENCE_TEMPLATE_BODY, longDate, parseAbsentCsv, todayInIndia } from './absence-template'

describe('absence alerts', () => {
  it('dates are Indian time and read well', () => {
    expect(todayInIndia(new Date('2026-12-14T19:00:00Z'))).toBe('2026-12-15')
    expect(todayInIndia(new Date('2026-12-14T18:00:00Z'))).toBe('2026-12-14')
    expect(longDate('2026-12-15')).toMatch(/15 December 2026/)
  })
  it('reads an absent list', () => {
    const r = parseAbsentCsv('Std,Div,Roll No\nClass 4,B,12\nClass 4,B,13\n')
    expect(r.error).toBeUndefined()
    expect(r.rows.map((x) => x.roll_no)).toEqual(['12', '13'])
    expect(parseAbsentCsv('Phone\n123\n').error).toBeTruthy()
  })
  it('template body does not start or end with a variable', () => {
    expect(ABSENCE_TEMPLATE_BODY.startsWith('{{')).toBe(false)
    expect(/\}\}\W*$/.test(ABSENCE_TEMPLATE_BODY)).toBe(false)
  })
})
