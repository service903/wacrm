import { describe, expect, it } from 'vitest'

import {
  PRESETS,
  dueDateInWindow,
  fillTitle,
  financialYear,
  nextDueDate,
  parseDatesText,
  parseReminderInput,
  previousQuarter,
} from './calendar'

const monthly = (day: number, before = 3) => ({ frequency: 'monthly' as const, day_of_month: day, dates: [], days_before: before })
const dated = (dates: string[], before = 7) => ({ frequency: 'dates' as const, day_of_month: null, dates, days_before: before })

describe('nextDueDate', () => {
  it('finds this month or next for a monthly date', () => {
    expect(nextDueDate(monthly(7), '2026-12-05')).toBe('2026-12-07')
    expect(nextDueDate(monthly(7), '2026-12-07')).toBe('2026-12-07')
    expect(nextDueDate(monthly(7), '2026-12-08')).toBe('2027-01-07')
  })

  it('keeps the 31st inside short months', () => {
    expect(nextDueDate(monthly(31), '2027-02-01')).toBe('2027-02-28')
    expect(nextDueDate(monthly(31), '2026-06-15')).toBe('2026-06-30')
  })

  it('picks the nearest fixed date, rolling into next year', () => {
    const adv = dated(['06-15', '09-15', '12-15', '03-15'])
    expect(nextDueDate(adv, '2026-12-13')).toBe('2026-12-15')
    expect(nextDueDate(adv, '2026-12-16')).toBe('2027-03-15')
    expect(nextDueDate(dated(['07-31']), '2026-08-01')).toBe('2027-07-31')
  })
})

describe('dueDateInWindow', () => {
  it('opens days before the due date and closes after it', () => {
    expect(dueDateInWindow(monthly(7, 3), '2026-12-03')).toBeNull()
    expect(dueDateInWindow(monthly(7, 3), '2026-12-04')).toBe('2026-12-07')
    expect(dueDateInWindow(monthly(7, 3), '2026-12-07')).toBe('2026-12-07')
    expect(dueDateInWindow(monthly(7, 0), '2026-12-06')).toBeNull()
  })

  it('works across the new year', () => {
    expect(dueDateInWindow(monthly(2, 5), '2026-12-29')).toBe('2027-01-02')
  })
})

describe('periods', () => {
  it('names the financial year', () => {
    expect(financialYear('2026-12-15')).toBe('2026-27')
    expect(financialYear('2027-03-15')).toBe('2026-27')
    expect(financialYear('2027-04-01')).toBe('2027-28')
  })

  it('names the quarter a TDS return is for', () => {
    expect(previousQuarter('2026-07-31')).toBe('Q1 (Apr to Jun 2026)')
    expect(previousQuarter('2026-10-31')).toBe('Q2 (Jul to Sep 2026)')
    expect(previousQuarter('2027-01-31')).toBe('Q3 (Oct to Dec 2026)')
    expect(previousQuarter('2027-05-31')).toBe('Q4 (Jan to Mar 2027)')
  })

  it('fills the title', () => {
    expect(fillTitle('TDS payment for {month}', '2027-01-07')).toBe('TDS payment for December 2026')
    expect(fillTitle('Advance tax instalment for {fy}', '2027-03-15')).toBe('Advance tax instalment for FY 2026-27')
    expect(fillTitle('Income tax return for {last_fy}', '2027-07-31')).toBe('Income tax return for FY 2026-27')
    expect(fillTitle('Plain text', '2027-07-31')).toBe('Plain text')
  })

  it('has sensible presets', () => {
    for (const p of PRESETS) {
      const parsed = parseReminderInput({ ...p, preset: p.key, tag_ids: [], enabled: false })
      expect('value' in parsed).toBe(true)
    }
  })
})

describe('parseDatesText', () => {
  it('reads day/month and day month-name', () => {
    expect(parseDatesText('15/06, 15/09')).toEqual(['06-15', '09-15'])
    expect(parseDatesText('15 Jun, 31 July')).toEqual(['06-15', '07-31'])
    expect(parseDatesText('29/02')).toEqual(['02-29'])
  })

  it('refuses nonsense', () => {
    expect(parseDatesText('')).toBeNull()
    expect(parseDatesText('31/02')).toBeNull()
    expect(parseDatesText('soon')).toBeNull()
  })
})

describe('parseReminderInput', () => {
  const tag = '0b6f4c1e-9d2a-4f7e-8c3b-1a2b3c4d5e6f'

  it('accepts a monthly reminder', () => {
    const r = parseReminderInput({ title: ' TDS  for {month} ', frequency: 'monthly', day_of_month: 7, days_before: 3, tag_ids: [tag, tag] })
    expect(r).toEqual({
      value: expect.objectContaining({ title: 'TDS for {month}', day_of_month: 7, dates: [], tag_ids: [tag], enabled: false }),
    })
  })

  it('needs tags and a template before it is turned on', () => {
    expect(parseReminderInput({ title: 'x', frequency: 'monthly', day_of_month: 7, days_before: 3, enabled: true })).toHaveProperty('error')
    expect(
      parseReminderInput({ title: 'x', frequency: 'monthly', day_of_month: 7, days_before: 3, tag_ids: [tag], enabled: true }),
    ).toHaveProperty('error')
    expect(
      parseReminderInput({
        title: 'x',
        frequency: 'monthly',
        day_of_month: 7,
        days_before: 3,
        tag_ids: [tag],
        template_name: 'compliance_reminder',
        enabled: true,
      }),
    ).toHaveProperty('value')
  })

  it('checks the schedule', () => {
    expect(parseReminderInput({ title: 'x', frequency: 'monthly', day_of_month: 32, days_before: 3 })).toHaveProperty('error')
    expect(parseReminderInput({ title: 'x', frequency: 'dates', dates: ['13-01'], days_before: 3 })).toHaveProperty('error')
    expect(parseReminderInput({ title: 'x', frequency: 'dates', dates: ['12-31'], days_before: 31 })).toHaveProperty('error')
    expect(parseReminderInput({ title: '', frequency: 'monthly', day_of_month: 1, days_before: 0 })).toHaveProperty('error')
  })
})
