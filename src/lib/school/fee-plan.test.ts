import { describe, expect, it } from 'vitest'

import { FEE_TEMPLATE_BODY, parseFeePlan, planTotal, termLines } from './fee-plan'

const ok = {
  name: 'Annual fees 2026-27',
  class_names: ['Class 1', 'Class 1', ''],
  items: [{ name: 'Tuition fee', amount: 4800000, gst_rate: 0 }, { name: 'Lab fee', amount: 100000, gst_rate: 7 }],
  terms: [
    { label: 'Term 1', percent: 40, issue_on: '2026-06-01', due_on: '2026-06-15' },
    { label: 'Term 2', percent: 30, issue_on: '2026-10-01', due_on: '2026-10-15' },
    { label: 'Term 3', percent: 30, issue_on: '2027-01-02', due_on: '2027-01-15' },
  ],
  notice_template: 'fee_notice|en',
}

describe('parseFeePlan', () => {
  it('accepts a good plan and cleans it', () => {
    const r = parseFeePlan(ok)
    if ('error' in r) throw new Error(r.error)
    expect(r.class_names).toEqual(['Class 1'])
    expect(r.items[1].gst_rate).toBe(0) // 7% is not a GST rate
    expect(r.notice_template_name).toBe('fee_notice')
    expect(planTotal(r.items)).toBe(4900000)
  })
  it('needs terms that add up to 100%', () => {
    expect(parseFeePlan({ ...ok, terms: ok.terms.slice(0, 2) })).toEqual({ error: expect.stringMatching(/70%/) })
  })
  it('refuses a due date before the bill date, and no fees', () => {
    expect(parseFeePlan({ ...ok, terms: [{ label: 'T', percent: 100, issue_on: '2026-06-10', due_on: '2026-06-01' }] })).toHaveProperty('error')
    expect(parseFeePlan({ ...ok, items: [] })).toHaveProperty('error')
  })
})

describe('termLines', () => {
  it('splits in whole rupees and the last term takes the rest', () => {
    const items = [{ name: 'Tuition', amount: 1000000, gst_rate: 0, hsn: '' }] // Rs 10,000
    const t1 = termLines(items, 33.33, false)
    const t2 = termLines(items, 33.33, false, [33.33])
    const t3 = termLines(items, 33.34, true, [33.33, 33.33])
    expect(t1[0].amount % 100).toBe(0)
    expect(t1[0].amount + t2[0].amount + t3[0].amount).toBe(1000000)
  })
  it('template body does not start or end with a variable', () => {
    expect(FEE_TEMPLATE_BODY.startsWith('{{')).toBe(false)
    expect(/\}\}\W*$/.test(FEE_TEMPLATE_BODY)).toBe(false)
  })
})
