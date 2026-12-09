import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/notifications/web-push', () => ({ sendPushToAccount: vi.fn(async () => {}) }))

import { sendPushToAccount } from '@/lib/notifications/web-push'

import { dayBounds, parseTaskInput, sendDueTaskReminders, TaskError } from './tasks'

const ID = '3f2b9c1e-8a7d-4e6f-9b0a-1c2d3e4f5a6b'

describe('parseTaskInput', () => {
  it('requires a title on create and trims it', () => {
    expect(() => parseTaskInput({}, false)).toThrow(TaskError)
    expect(parseTaskInput({ title: '  Call   Ravi ' }, false)).toEqual({ title: 'Call Ravi' })
  })

  it('only returns fields that were sent on update', () => {
    expect(parseTaskInput({ status: 'done' }, true)).toEqual({ status: 'done' })
    expect(parseTaskInput({ due_at: '', contact_id: null }, true)).toEqual({ due_at: null, contact_id: null })
  })

  it('normalises dates and rejects bad values', () => {
    expect(parseTaskInput({ title: 'x', due_at: '2026-12-10T04:30:00.000Z' }, false).due_at).toBe('2026-12-10T04:30:00.000Z')
    expect(() => parseTaskInput({ title: 'x', due_at: 'soon' }, false)).toThrow('due date')
    expect(() => parseTaskInput({ contact_id: 'abc' }, true)).toThrow('Invalid link')
    expect(() => parseTaskInput({ status: 'later' }, true)).toThrow('Invalid status')
    expect(() => parseTaskInput({ title: 'x'.repeat(201) }, false)).toThrow('too long')
    expect(parseTaskInput({ assigned_to: ID }, true)).toEqual({ assigned_to: ID })
  })
})

describe('dayBounds', () => {
  it('gives the local day in India (UTC+5:30, offset -330)', () => {
    // 9 Dec 2026, 20:00 UTC = 10 Dec 01:30 IST
    const { start, end } = dayBounds(new Date('2026-12-09T20:00:00Z'), -330)
    expect(start).toBe('2026-12-09T18:30:00.000Z')
    expect(end).toBe('2026-12-10T18:30:00.000Z')
  })

  it('works for UTC', () => {
    const { start, end } = dayBounds(new Date('2026-12-09T20:00:00Z'), 0)
    expect(start).toBe('2026-12-09T00:00:00.000Z')
    expect(end).toBe('2026-12-10T00:00:00.000Z')
  })
})

/** A tiny stand-in for the Supabase query builder. */
function fakeDb(dueTasks: Record<string, unknown>[], claimable: Set<string>) {
  const inserted: Record<string, unknown>[] = []
  const db = {
    inserted,
    from(table: string) {
      const state: { op?: string; id?: string; row?: Record<string, unknown> } = {}
      const chain: Record<string, unknown> = {}
      const self = () => chain
      Object.assign(chain, {
        select: self,
        eq: (col: string, val: string) => {
          if (col === 'id') state.id = val
          return chain
        },
        is: self,
        not: self,
        lte: self,
        order: self,
        limit: async () => ({ data: dueTasks, error: null }),
        update: () => {
          state.op = 'update'
          return chain
        },
        insert: async (row: Record<string, unknown>) => {
          inserted.push({ table, ...row })
          return { error: null }
        },
        maybeSingle: async () => {
          if (table === 'tasks' && state.op === 'update') {
            const ok = claimable.delete(state.id!)
            return { data: ok ? { id: state.id } : null }
          }
          if (table === 'contacts') return { data: { name: 'Ravi', phone: '91999' } }
          return { data: null }
        },
      })
      return chain
    },
  }
  return db
}

describe('sendDueTaskReminders', () => {
  it('reminds the owner once per task and skips tasks another run claimed', async () => {
    const tasks = [
      { id: 'a', account_id: 'acc', title: 'Call Ravi', due_at: '2026-12-09T10:00:00Z', contact_id: 'c1', assigned_to: 'u1', created_by: 'u2' },
      { id: 'b', account_id: 'acc', title: 'Send quote', due_at: '2026-12-09T10:00:00Z', contact_id: null, assigned_to: null, created_by: 'u2' },
      { id: 'c', account_id: 'acc', title: 'Taken', due_at: '2026-12-09T10:00:00Z', contact_id: null, assigned_to: 'u1', created_by: 'u1' },
    ]
    const db = fakeDb(tasks, new Set(['a', 'b']))
    const sent = await sendDueTaskReminders(db as never, new Date('2026-12-09T11:00:00Z'))

    expect(sent).toBe(2)
    const notes = db.inserted.filter((r) => r.table === 'notifications')
    expect(notes.map((n) => n.user_id)).toEqual(['u1', 'u2'])
    expect(notes[0]).toMatchObject({ type: 'task_due', task_id: 'a', title: 'Task due: Call Ravi', body: 'Ravi' })
    expect(sendPushToAccount).toHaveBeenCalledTimes(2)
  })
})
