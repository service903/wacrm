import { describe, expect, it } from 'vitest'

import { byCategory, mayChange, monthlyFigures, monthRange, monthsUpTo, nextClaimStatus, parseExpense } from './expenses'

const account = '11111111-1111-1111-1111-111111111111'
const ok = { expense_date: '2026-12-26', description: 'Apostille fee', amount: 50000 }

describe('expenses', () => {
  it('checks what was typed', () => {
    expect(parseExpense(ok, account)).toMatchObject({ expense: { category: 'Other', paid_by: 'business', gst_amount: 0 } })
    expect(parseExpense({ ...ok, amount: 0 }, account)).toHaveProperty('error')
    expect(parseExpense({ ...ok, gst_amount: 50000 }, account)).toHaveProperty('error')
    expect(parseExpense({ ...ok, billable: true }, account)).toHaveProperty('error')
    expect(parseExpense({ ...ok, receipt_path: 'account-other/expenses/x.pdf' }, account)).toHaveProperty('error')
    expect(parseExpense({ ...ok, receipt_path: `account-${account}/expenses/a/x.pdf` }, account)).toMatchObject({ expense: { receipt_name: 'Receipt' } })
  })
  it('moves a claim one step at a time', () => {
    expect(nextClaimStatus('submitted', 'approve')).toBe('approved')
    expect(nextClaimStatus('approved', 'repaid')).toBe('repaid')
    expect(nextClaimStatus('submitted', 'repaid')).toBeNull()
    expect(nextClaimStatus(null, 'approve')).toBeNull()
  })
  it('locks a decided claim for the team member', () => {
    expect(mayChange({ created_by: 'a', claim_status: 'submitted' }, 'a', false)).toBe(true)
    expect(mayChange({ created_by: 'a', claim_status: 'approved' }, 'a', false)).toBe(false)
    expect(mayChange({ created_by: 'b', claim_status: null }, 'a', false)).toBe(false)
  })
  it('adds up the months, without rejected claims', () => {
    expect(monthsUpTo('2027-01', 3)).toEqual(['2026-11', '2026-12', '2027-01'])
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', before: '2027-01-01' })
    const rows = [
      { amount: 100, expense_date: '2026-12-02', claim_status: null, category: 'Travel' },
      { amount: 900, expense_date: '2026-12-03', claim_status: 'rejected' as const, category: 'Travel' },
    ]
    expect(byCategory(rows)).toEqual([{ category: 'Travel', amount: 100 }])
    // 30 Nov 20:00 UTC is already December in India.
    expect(monthlyFigures(['2026-12'], [{ total: 500, paid_at: '2026-11-30T20:00:00Z' }], rows)).toEqual([{ month: '2026-12', moneyIn: 500, moneyOut: 100 }])
  })
})
