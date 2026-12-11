import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: vi.fn() }))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ resolveConversationByPhone: vi.fn() }))

import {
  cleanPhones,
  istDate,
  istHour,
  istRanges,
  normalizeSummarySettings,
  parseSummarySettings,
  summaryText,
  summaryValues,
  type Summary,
} from './daily-summary'

const SAMPLE: Summary = {
  business: 'Legalright',
  dayLabel: 'Thu 10 Dec',
  leads: 6,
  newDeals: 3,
  won: { count: 2, value: 45000 },
  paid: { count: 1, total: 6250000 },
  toCollect: { count: 7, total: 12000000 },
  waitingChats: 2,
  awaitingSignature: 1,
  docsPending: 5,
  reviewIssues: 0,
  tasksDue: 3,
  appointments: 2,
}

describe('India dates', () => {
  it('uses the India date and hour', () => {
    // 11 Dec 2026, 1:00 am India = 10 Dec 19:30 UTC
    const now = new Date('2026-12-10T19:30:00Z')
    expect(istDate(now)).toBe('2026-12-11')
    expect(istHour(now)).toBe(1)
  })
  it('covers yesterday from midnight to midnight, India time', () => {
    const r = istRanges(new Date('2026-12-11T04:00:00Z')) // 9:30 am India, 11 Dec
    expect(r.yesterday.from).toBe('2026-12-09T18:30:00.000Z')
    expect(r.yesterday.to).toBe('2026-12-10T18:30:00.000Z')
    expect(r.today.to).toBe('2026-12-11T18:30:00.000Z')
    expect(r.dayLabel).toBe('Thu 10 Dec')
  })
})

describe('summary settings', () => {
  it('cleans numbers, adds +91 to 10 digit numbers and drops repeats', () => {
    expect(cleanPhones('98765 43210\n+91 98765 43210, +1 415 555 1212')).toEqual({ phones: ['+919876543210', '+14155551212'] })
    expect(cleanPhones(['abc'])).toEqual({ bad: 'abc' })
    expect(cleanPhones(['9876543210', '9876543211', '9876543212', '9876543213', '9876543214', '9876543215'])).toHaveProperty('phones.length', 5)
  })
  it('refuses switching on with no numbers, a bad number or a bad hour', () => {
    expect(parseSummarySettings({ enabled: true, phones: '', send_hour: 9 })).toHaveProperty('error')
    expect(parseSummarySettings({ phones: 'call me', send_hour: 9 })).toHaveProperty('error')
    expect(parseSummarySettings({ phones: '', send_hour: 3 })).toHaveProperty('error')
  })
  it('keeps good settings', () => {
    expect(parseSummarySettings({ enabled: true, phones: '9876543210', send_hour: 8, template_name: 'daily_business_summary', template_language: 'en' })).toEqual({
      enabled: true,
      phones: ['+919876543210'],
      send_hour: 8,
      template_name: 'daily_business_summary',
      template_language: 'en',
    })
  })
  it('fills defaults for a missing row', () => {
    expect(normalizeSummarySettings(null)).toMatchObject({ enabled: false, phones: [], send_hour: 9, template_name: null })
  })
})

describe('summary wording', () => {
  it('gives the 12 template values in order, with amounts', () => {
    expect(summaryValues(SAMPLE)).toEqual([
      'Legalright, Thu 10 Dec',
      '6',
      '3',
      '2 (₹45,000)',
      '1 (₹62,500)',
      '7 invoices (₹1,20,000)',
      '2',
      '1',
      '5',
      '0',
      '3',
      '2',
    ])
  })
  it('leaves out amounts when there is nothing', () => {
    const v = summaryValues({ ...SAMPLE, won: { count: 0, value: 0 }, toCollect: { count: 0, total: 0 } })
    expect(v[3]).toBe('0')
    expect(v[5]).toBe('0 invoices')
  })
  it('never puts line breaks inside a template value', () => {
    expect(summaryValues({ ...SAMPLE, business: 'Line\nbreak' }).every((v) => !/[\n\t]/.test(v))).toBe(true)
  })
  it('writes the plain message with the CRM link', () => {
    const text = summaryText(SAMPLE, 'https://crm.example/dashboard')
    expect(text).toContain('New leads: 6')
    expect(text).toContain('Still to collect: 7 invoices (₹1,20,000)')
    expect(text.endsWith('https://crm.example/dashboard')).toBe(true)
  })
})
