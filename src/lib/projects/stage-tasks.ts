/**
 * A stage with a person or a due date has one task (migration 117), so
 * the task reminders, the Tasks page and the calendar cover it. This
 * brings those tasks in line with the stages; call it after any change.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { notifyTask } from '@/lib/tasks/tasks'

import type { ProjectRow, StageRow } from './projects'

/** The reminder time on the due date: 10 am in India. */
export const stageDueAt = (date: string) => new Date(`${date}T10:00:00+05:30`).toISOString()

interface StageTask {
  id: string
  stage_id: string
  due_at: string | null
  assigned_to: string | null
  status: 'open' | 'done'
}

export async function syncStageTasks(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  projectId: string,
  /** A stage just marked "not done yet": its task opens again. */
  reopened?: string,
): Promise<void> {
  const { data: p } = await db.from('projects').select('*').eq('id', projectId).eq('account_id', accountId).maybeSingle()
  if (!p) return
  const project = p as ProjectRow & { created_by: string | null }
  const { data: st } = await db.from('project_stages').select('*').eq('project_id', projectId)
  const { data: ts, error } = await db.from('tasks').select('id, stage_id, due_at, assigned_to, status').eq('project_id', projectId).not('stage_id', 'is', null)
  // Before migration 117 there is nothing to keep in step.
  if (error) return
  const tasks = new Map(((ts ?? []) as StageTask[]).map((t) => [t.stage_id, t]))
  const now = new Date().toISOString()

  for (const stage of (st ?? []) as StageRow[]) {
    const task = tasks.get(stage.id)
    const done = stage.status === 'done'
    if (!stage.due_date && !stage.assigned_to) {
      if (task && task.status === 'open') await db.from('tasks').delete().eq('id', task.id)
      continue
    }
    const dueAt = stage.due_date ? stageDueAt(stage.due_date) : null
    const assignee = stage.assigned_to ?? project.created_by ?? userId
    // A task ticked off on the Tasks page stays done while its stage is open.
    const status = done ? 'done' : task && stage.id !== reopened ? task.status : 'open'
    const fields = {
      title: `${project.name}: ${stage.name}`.slice(0, 200),
      due_at: dueAt,
      assigned_to: assignee,
      contact_id: project.contact_id,
      status,
      updated_at: now,
    }
    const dueChanged = task ? new Date(task.due_at ?? 0).getTime() !== new Date(dueAt ?? 0).getTime() : false
    const done_at = status === 'done' ? { completed_at: now, completed_by: userId } : { completed_at: null, completed_by: null }
    let taskId = task?.id ?? null
    if (task) {
      await db
        .from('tasks')
        .update({ ...fields, ...(task.status !== fields.status ? done_at : {}), ...(dueChanged ? { reminded_at: null } : {}) })
        .eq('id', task.id)
    } else {
      // A stage already finished needs no task.
      if (done) continue
      const { data: made } = await db
        .from('tasks')
        .insert({ ...fields, account_id: accountId, project_id: projectId, stage_id: stage.id, created_by: userId })
        .select('id')
        .single()
      taskId = (made as { id: string } | null)?.id ?? null
    }
    if (taskId && !done && assignee !== userId && task?.assigned_to !== assignee) {
      await notifyTask(db, {
        type: 'task_assigned',
        accountId,
        userId: assignee,
        actorUserId: userId,
        task: { id: taskId, title: fields.title, due_at: dueAt, contact_id: project.contact_id },
      })
    }
  }
}
