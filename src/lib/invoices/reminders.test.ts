import { describe, expect, it, vi } from 'vitest'

import {
  addDays,
  ageBucket,
  ageing,
  cleanSchedule,
  daysBetween,
  formatDay,
  isPoliteHour,
  newPayToken,
  nextReminderDate,
  normalizeReminderSettings,
  parsePaidClaim,
  parseReminderSettings,
  PAY_TOKEN_RE,
  reminderText,
  reminderValues,
  runPaymentReminders,
  upiLink,
} from './reminders'

describe('dates', () => {
  it('adds days across months and years', () => {
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04')
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
  })
  it('counts days between', () => {
    expect(daysBetween('2026-12-01', '2026-12-31')).toBe(30)
    expect(daysBetween('2026-12-31', '2026-12-01')).toBe(-30)
  })
  it('formats a day', () => {
    expect(formatDay('2026-12-05')).toBe('5 Dec 2026')
  })
  it('only reminds between 10 am and 7 pm India time', () => {
    expect(isPoliteHour(new Date('2026-12-10T04:30:00Z'))).toBe(true) // 10:00 IST
    expect(isPoliteHour(new Date('2026-12-10T04:29:00Z'))).toBe(false) // 09:59 IST
    expect(isPoliteHour(new Date('2026-12-10T13:29:00Z'))).toBe(true) // 18:59 IST
    expect(isPoliteHour(new Date('2026-12-10T13:30:00Z'))).toBe(false) // 19:00 IST
  })
})

describe('settings', () => {
  it('cleans the schedule', () => {
    expect(cleanSchedule([7, 0, 3, 3])).toEqual([0, 3, 7])
    expect(cleanSchedule([])).toBeNull()
    expect(cleanSchedule([1, 2, 3, 4, 5, 6, 7])).toBeNull()
    expect(cleanSchedule([-1])).toBeNull()
    expect(cleanSchedule([121])).toBeNull()
    expect(cleanSchedule([1.5])).toBeNull()
  })
  it('falls back to defaults', () => {
    const s = normalizeReminderSettings(null, 'acc')
    expect(s).toMatchObject({ enabled: false, due_days: 7, schedule: [0, 3, 7, 15], template_name: null })
  })
  it('checks a save', () => {
    const ok = parseReminderSettings({ enabled: true, due_days: 10, schedule: [0, 5], template_name: 'payment_reminder', template_language: 'en', upi_id: 'shop@okhdfcbank' })
    expect('settings' in ok && ok.settings).toMatchObject({ enabled: true, due_days: 10, schedule: [0, 5], upi_id: 'shop@okhdfcbank' })
    // Without a template, reminders can still be switched on: they go by email only.
    const noTemplate = parseReminderSettings({ enabled: true, due_days: 7, schedule: [0] })
    expect('settings' in noTemplate && noTemplate.settings).toMatchObject({ enabled: true, template_name: null })
    expect('error' in parseReminderSettings({ due_days: 7, schedule: [0], upi_id: 'not a upi' })).toBe(true)
    expect('error' in parseReminderSettings({ due_days: 400, schedule: [0] })).toBe(true)
    expect('error' in parseReminderSettings({ due_days: 7, schedule: 'x' })).toBe(true)
  })
})

describe('nextReminderDate', () => {
  const schedule = [0, 3, 7, 15]
  const inv = { invoice_date: '2026-12-01', due_date: '2026-12-08', reminders_sent: 0, last_reminder_at: null }

  it('first reminder on the due date', () => {
    expect(nextReminderDate(inv, schedule)).toBe('2026-12-08')
  })
  it('later reminders follow the plan', () => {
    expect(nextReminderDate({ ...inv, reminders_sent: 1, last_reminder_at: '2026-12-08T05:00:00Z' }, schedule)).toBe('2026-12-11')
    expect(nextReminderDate({ ...inv, reminders_sent: 3, last_reminder_at: '2026-12-15T05:00:00Z' }, schedule)).toBe('2026-12-23')
  })
  it('stops after the last reminder', () => {
    expect(nextReminderDate({ ...inv, reminders_sent: 4, last_reminder_at: '2026-12-23T05:00:00Z' }, schedule)).toBeNull()
  })
  it('does not bunch reminders for an invoice that was already long overdue', () => {
    // Reminders switched on 40 days after the due date: the first went
    // on 17 Jan, the second waits the plan's 3 day gap, not "today".
    const late = { ...inv, reminders_sent: 1, last_reminder_at: '2027-01-17T05:00:00Z' }
    expect(nextReminderDate(late, schedule)).toBe('2027-01-20')
  })
  it('uses 7 days after the invoice date when there is no due date', () => {
    expect(nextReminderDate({ ...inv, due_date: null }, schedule)).toBe('2026-12-08')
  })
})

describe('ageing', () => {
  const today = '2026-12-31'
  it('puts invoices in buckets', () => {
    expect(ageBucket('2027-01-05', today)).toBe('notDue')
    expect(ageBucket('2026-12-31', today)).toBe('notDue')
    expect(ageBucket('2026-12-30', today)).toBe('d1_30')
    expect(ageBucket('2026-11-21', today)).toBe('d31_60')
    expect(ageBucket('2026-10-01', today)).toBe('d60plus')
    expect(ageBucket(null, today)).toBe('notDue')
  })
  it('sums what is owed, by customer', () => {
    const rows = [
      { status: 'unpaid', total: 100_00, due_date: '2027-01-05', customer_name: 'Anu', customer_phone: '919800000001' },
      { status: 'unpaid', total: 250_00, due_date: '2026-12-01', customer_name: 'Anu', customer_phone: '919800000001', paid_claim: { utr: 'X' } },
      { status: 'unpaid', total: 500_00, due_date: '2026-09-01', customer_name: 'Rahul', customer_phone: '919800000002' },
      { status: 'paid', total: 999_00, due_date: '2026-09-01', customer_name: 'Paid', customer_phone: null },
    ]
    const a = ageing(rows, today)
    expect(a.total).toBe(850_00)
    expect(a.count).toBe(3)
    expect(a.overdue).toBe(750_00)
    expect(a.overdueCount).toBe(2)
    expect(a.claims).toBe(1)
    expect(a.buckets.d1_30).toEqual({ amount: 250_00, count: 1 })
    expect(a.buckets.d60plus).toEqual({ amount: 500_00, count: 1 })
    expect(a.topCustomers[0]).toMatchObject({ name: 'Rahul', amount: 500_00 })
    expect(a.topCustomers[1]).toMatchObject({ name: 'Anu', amount: 350_00, count: 2, oldestDue: '2026-12-01' })
  })
})

describe('pay link and UPI', () => {
  it('makes unguessable tokens', () => {
    const a = newPayToken()
    expect(a).toMatch(PAY_TOKEN_RE)
    expect(newPayToken()).not.toBe(a)
  })
  it('builds a UPI link', () => {
    expect(upiLink('shop@okhdfcbank', 'Zenith Home', 17_699_00, 'Invoice INV/26-27/0012')).toBe(
      'upi://pay?pa=shop@okhdfcbank&pn=Zenith%20Home&am=17699.00&cu=INR&tn=Invoice%20INV%2F26-27%2F0012',
    )
  })
})

describe('the customer says "I have paid"', () => {
  const now = new Date('2026-12-10T06:00:00Z')
  it('accepts a UTR and date', () => {
    expect(parsePaidClaim({ utr: ' 4123 4567 8901 ', paid_on: '2026-12-09', note: 'paid\nby GPay' }, now)).toEqual({
      claim: { utr: '412345678901', paid_on: '2026-12-09', note: 'paid by GPay', at: now.toISOString() },
    })
  })
  it('refuses bad input', () => {
    expect('error' in parsePaidClaim({ utr: '12', paid_on: '2026-12-09' }, now)).toBe(true)
    expect('error' in parsePaidClaim({ utr: '412345678901', paid_on: '2026-12-11' }, now)).toBe(true)
    expect('error' in parsePaidClaim({ utr: '412345678901', paid_on: 'yesterday' }, now)).toBe(true)
    expect('error' in parsePaidClaim(null, now)).toBe(true)
  })
})

describe('message text', () => {
  const v = { name: 'Anu', number: 'INV/26-27/0012', amount: '17,699.00', due: '12 Dec 2026', business: 'Zenith Home' }
  it('fills template values in order', () => {
    expect(reminderValues(5, v)).toEqual(['Anu', 'INV/26-27/0012', '17,699.00', '12 Dec 2026', 'Zenith Home'])
    expect(reminderValues(2, v)).toEqual(['Anu', 'INV/26-27/0012'])
    expect(reminderValues(6, v)[5]).toBe('Zenith Home')
    expect(reminderValues(1, { ...v, name: '' })).toEqual(['there'])
  })
  it('writes the plain message', () => {
    const text = reminderText({ ...v, link: 'https://crm.example.com/pay/abc' })
    expect(text).toContain('invoice INV/26-27/0012 for ₹17,699.00 was due on 12 Dec 2026')
    expect(text).toContain('https://crm.example.com/pay/abc')
    expect(reminderText({ ...v, link: null })).not.toContain('http')
  })
})

describe('runPaymentReminders', () => {
  it('does nothing outside polite hours', async () => {
    const from = vi.fn()
    expect(await runPaymentReminders({ from } as never, new Date('2026-12-10T20:00:00Z'))).toBe(0)
    expect(from).not.toHaveBeenCalled()
  })
  it('does nothing when no account has reminders on (or migration 085 is not run)', async () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      not: () => Promise.resolve({ data: null, error: { message: 'relation does not exist' } }),
    }
    const from = vi.fn(() => chain)
    expect(await runPaymentReminders({ from } as never, new Date('2026-12-10T06:00:00Z'))).toBe(0)
    expect(from).toHaveBeenCalledTimes(1)
  })
})
