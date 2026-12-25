// ============================================================
// /api/tasks (migration 080)
//   GET  ?view=open|today|overdue|upcoming|done|all &mine=1
//        &contact_id= &deal_id= &tz=<minutes>     (any member)
//        tasks plus counts for the view tabs
//   POST { title, notes?, due_at?, contact_id?, deal_id?, assigned_to? }
//        (agent+); assigning someone else alerts them
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  checkTaskLinks,
  dayBounds,
  notifyTask,
  parseTaskInput,
  TASK_COLUMNS,
  TASK_VIEWS,
  TaskError,
  uuidOrNull,
  type TaskView,
} from '@/lib/tasks/tasks'

const LIMIT = 300

export async function GET(request: Request) {
  try {
    const { accountId, userId } = await getCurrentAccount()
    const url = new URL(request.url)
    const view = (TASK_VIEWS as string[]).includes(url.searchParams.get('view') ?? '')
      ? (url.searchParams.get('view') as TaskView)
      : 'open'
    const mine = url.searchParams.get('mine') === '1'
    const contactId = uuidOrNull(url.searchParams.get('contact_id'))
    const dealId = uuidOrNull(url.searchParams.get('deal_id'))
    const tz = Math.max(-840, Math.min(840, Number(url.searchParams.get('tz') ?? '-330') || 0))
    const now = new Date()
    const { start, end } = dayBounds(now, tz)
    const db = supabaseAdmin()

    const base = () => {
      let q = db.from('tasks').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'open')
      if (mine) q = q.eq('assigned_to', userId)
      if (contactId) q = q.eq('contact_id', contactId)
      if (dealId) q = q.eq('deal_id', dealId)
      return q
    }

    let query = db
      .from('tasks')
      .select(`${TASK_COLUMNS}, contact:contacts(id, name, phone), deal:deals(id, title)`)
      .eq('account_id', accountId)
    if (mine) query = query.eq('assigned_to', userId)
    if (contactId) query = query.eq('contact_id', contactId)
    if (dealId) query = query.eq('deal_id', dealId)

    if (view === 'done') {
      query = query.eq('status', 'done').order('completed_at', { ascending: false })
    } else if (view === 'all') {
      query = query.order('status', { ascending: false }).order('due_at', { ascending: true, nullsFirst: false })
    } else {
      query = query.eq('status', 'open')
      if (view === 'today') query = query.gte('due_at', start).lt('due_at', end)
      if (view === 'overdue') query = query.lt('due_at', now.toISOString())
      if (view === 'upcoming') query = query.gte('due_at', end)
      query = query.order('due_at', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false })
    }

    const [{ data, error }, open, overdue, today] = await Promise.all([
      query.limit(LIMIT),
      base(),
      base().lt('due_at', now.toISOString()),
      base().gte('due_at', start).lt('due_at', end),
    ])
    if (error) throw error

    return NextResponse.json({
      tasks: data ?? [],
      counts: { open: open.count ?? 0, overdue: overdue.count ?? 0, today: today.count ?? 0 },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    try {
      const input = parseTaskInput(body, false)
      if (!('assigned_to' in body)) input.assigned_to = userId
      await checkTaskLinks(db, accountId, input)

      const { data, error } = await db
        .from('tasks')
        .insert({
          account_id: accountId,
          created_by: userId,
          title: input.title,
          notes: input.notes ?? '',
          due_at: input.due_at ?? null,
          contact_id: input.contact_id ?? null,
          deal_id: input.deal_id ?? null,
          assigned_to: input.assigned_to ?? null,
          // Only when given, so tasks still save before migration 117.
          ...(input.project_id ? { project_id: input.project_id } : {}),
        })
        .select(TASK_COLUMNS)
        .single()
      if (error || !data) throw error ?? new Error('task insert failed')
      const task = data as { id: string; title: string; due_at: string | null; contact_id: string | null; assigned_to: string | null }

      if (task.assigned_to && task.assigned_to !== userId) {
        await notifyTask(db, { type: 'task_assigned', accountId, userId: task.assigned_to, actorUserId: userId, task })
      }
      return NextResponse.json({ task }, { status: 201 })
    } catch (err) {
      if (err instanceof TaskError) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
