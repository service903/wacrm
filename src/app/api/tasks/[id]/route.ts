// ============================================================
// /api/tasks/[id] (migration 080)
//   PATCH  any of { title, notes, due_at, contact_id, deal_id,
//          assigned_to, status }   (agent+)
//          Moving the due time re-arms the reminder; handing the task
//          to someone else alerts them.
//   DELETE (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkTaskLinks, notifyTask, parseTaskInput, TASK_COLUMNS, TaskError, uuidOrNull } from '@/lib/tasks/tasks'

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()

    try {
      const input = parseTaskInput(body, true)
      if (Object.keys(input).length === 0) throw new TaskError('Nothing to change.')
      await checkTaskLinks(db, accountId, input)

      const { data: before } = await db
        .from('tasks')
        .select('assigned_to, due_at, status')
        .eq('id', id)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      const prev = before as { assigned_to: string | null; due_at: string | null; status: string }

      const update: Record<string, unknown> = { ...input, updated_at: new Date().toISOString() }
      if ('due_at' in input && input.due_at !== prev.due_at) update.reminded_at = null
      if (input.status === 'done' && prev.status !== 'done') {
        update.completed_at = new Date().toISOString()
        update.completed_by = userId
      }
      if (input.status === 'open' && prev.status !== 'open') {
        update.completed_at = null
        update.completed_by = null
      }

      const { data, error } = await db
        .from('tasks')
        .update(update)
        .eq('id', id)
        .eq('account_id', accountId)
        .select(TASK_COLUMNS)
        .single()
      if (error || !data) throw error ?? new Error('task update failed')
      const task = data as { id: string; title: string; due_at: string | null; contact_id: string | null; assigned_to: string | null }

      if (task.assigned_to && task.assigned_to !== prev.assigned_to && task.assigned_to !== userId) {
        await notifyTask(db, { type: 'task_assigned', accountId, userId: task.assigned_to, actorUserId: userId, task })
      }
      return NextResponse.json({ task })
    } catch (err) {
      if (err instanceof TaskError) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data, error } = await supabaseAdmin()
      .from('tasks')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ deleted: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
