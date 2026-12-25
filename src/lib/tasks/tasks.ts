// ============================================================
// Tasks and reminders (migration 080). Server only.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { sendPushToAccount } from '@/lib/notifications/web-push'

export const TASK_COLUMNS =
  'id, title, notes, due_at, contact_id, deal_id, assigned_to, created_by, status, completed_at, completed_by, reminded_at, created_at, updated_at'

export const MAX_TITLE = 200
export const MAX_NOTES = 2000

export type TaskView = 'open' | 'today' | 'overdue' | 'upcoming' | 'done' | 'all'
export const TASK_VIEWS: TaskView[] = ['open', 'today', 'overdue', 'upcoming', 'done', 'all']

export class TaskError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'TaskError'
    this.status = status
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function uuidOrNull(v: unknown): string | null {
  return typeof v === 'string' && UUID_RE.test(v) ? v : null
}

export interface TaskInput {
  title?: string
  notes?: string
  due_at?: string | null
  contact_id?: string | null
  deal_id?: string | null
  assigned_to?: string | null
  status?: 'open' | 'done'
  /** Projects (migration 117): the project, and when work began. */
  project_id?: string | null
  started_at?: string | null
}

/**
 * Checks and normalises a create/update body. With `partial`, only the
 * fields present are returned (PATCH); otherwise a title is required.
 */
export function parseTaskInput(body: Record<string, unknown>, partial: boolean): TaskInput {
  const out: TaskInput = {}

  if ('title' in body || !partial) {
    const title = typeof body.title === 'string' ? body.title.replace(/\s+/g, ' ').trim() : ''
    if (!title) throw new TaskError('Give the task a title.')
    if (title.length > MAX_TITLE) throw new TaskError('The title is too long.')
    out.title = title
  }
  if ('notes' in body) {
    const notes = typeof body.notes === 'string' ? body.notes.trim() : ''
    if (notes.length > MAX_NOTES) throw new TaskError('The notes are too long.')
    out.notes = notes
  }
  if ('due_at' in body) {
    if (body.due_at === null || body.due_at === '') {
      out.due_at = null
    } else if (typeof body.due_at === 'string' && !Number.isNaN(Date.parse(body.due_at))) {
      out.due_at = new Date(body.due_at).toISOString()
    } else {
      throw new TaskError('The due date is not valid.')
    }
  }
  for (const key of ['contact_id', 'deal_id', 'assigned_to', 'project_id'] as const) {
    if (key in body) {
      if (body[key] === null || body[key] === '') out[key] = null
      else {
        const id = uuidOrNull(body[key])
        if (!id) throw new TaskError('Invalid link.')
        out[key] = id
      }
    }
  }
  if ('doing' in body) out.started_at = body.doing === true ? new Date().toISOString() : null
  if ('status' in body) {
    if (body.status !== 'open' && body.status !== 'done') throw new TaskError('Invalid status.')
    out.status = body.status
  }
  return out
}

/** Start and end of "today" for a browser in the given UTC offset (minutes, as Date#getTimezoneOffset). */
export function dayBounds(now: Date, tzOffsetMinutes: number): { start: string; end: string } {
  const local = new Date(now.getTime() - tzOffsetMinutes * 60_000)
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())
  const start = new Date(startLocal + tzOffsetMinutes * 60_000)
  const end = new Date(start.getTime() + 24 * 60 * 60_000)
  return { start: start.toISOString(), end: end.toISOString() }
}

/** Makes sure every linked record belongs to the account. */
export async function checkTaskLinks(db: SupabaseClient, accountId: string, input: TaskInput): Promise<void> {
  if (input.contact_id) {
    const { data } = await db.from('contacts').select('id').eq('id', input.contact_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new TaskError('Contact not found.', 404)
  }
  if (input.deal_id) {
    const { data } = await db.from('deals').select('id').eq('id', input.deal_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new TaskError('Deal not found.', 404)
  }
  if (input.project_id) {
    const { data } = await db.from('projects').select('id').eq('id', input.project_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new TaskError('Project not found.', 404)
  }
  if (input.assigned_to) {
    const { data } = await db.from('profiles').select('user_id').eq('user_id', input.assigned_to).eq('account_id', accountId).maybeSingle()
    if (!data) throw new TaskError('That person is not a member of this business.', 404)
  }
}

function dueLabel(dueAt: string | null): string {
  if (!dueAt) return ''
  return new Date(dueAt).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

async function contactName(db: SupabaseClient, contactId: string | null): Promise<string | null> {
  if (!contactId) return null
  const { data } = await db.from('contacts').select('name, phone').eq('id', contactId).maybeSingle()
  const c = data as { name?: string | null; phone?: string | null } | null
  return c?.name || c?.phone || null
}

/** Alert in the CRM plus a phone push for one member. Never throws. */
export async function notifyTask(
  db: SupabaseClient,
  args: {
    type: 'task_due' | 'task_assigned'
    accountId: string
    userId: string
    actorUserId?: string | null
    task: { id: string; title: string; due_at: string | null; contact_id: string | null }
  },
): Promise<void> {
  try {
    const who = await contactName(db, args.task.contact_id)
    const title = args.type === 'task_due' ? `Task due: ${args.task.title}` : `New task for you: ${args.task.title}`
    const parts = [who, args.type === 'task_assigned' ? dueLabel(args.task.due_at) : null].filter(Boolean)
    const body = parts.join(' · ') || null

    await db.from('notifications').insert({
      account_id: args.accountId,
      user_id: args.userId,
      type: args.type,
      task_id: args.task.id,
      contact_id: args.task.contact_id,
      actor_user_id: args.actorUserId ?? null,
      title: title.slice(0, 250),
      body,
    })
    await sendPushToAccount(db, {
      accountId: args.accountId,
      userId: args.userId,
      payload: { title, body: body ?? '', url: `/tasks?task=${args.task.id}`, conversationId: '' },
    })
  } catch (err) {
    console.error('[tasks] notify failed:', err)
  }
}

/**
 * Reminders for open tasks whose due time has passed, once each. Each
 * task is claimed (reminded_at set) before notifying, so overlapping
 * cron runs never remind twice. Returns how many were sent.
 */
export async function sendDueTaskReminders(db: SupabaseClient, now = new Date()): Promise<number> {
  const { data, error } = await db
    .from('tasks')
    .select('id, account_id, title, due_at, contact_id, assigned_to, created_by')
    .eq('status', 'open')
    .is('reminded_at', null)
    .not('due_at', 'is', null)
    .lte('due_at', now.toISOString())
    .order('due_at', { ascending: true })
    .limit(100)
  if (error) {
    console.error('[tasks] loading due tasks failed:', error.message)
    return 0
  }

  let sent = 0
  for (const t of (data ?? []) as Array<{
    id: string
    account_id: string
    title: string
    due_at: string
    contact_id: string | null
    assigned_to: string | null
    created_by: string | null
  }>) {
    const { data: claimed } = await db
      .from('tasks')
      .update({ reminded_at: now.toISOString() })
      .eq('id', t.id)
      .is('reminded_at', null)
      .select('id')
      .maybeSingle()
    if (!claimed) continue
    const userId = t.assigned_to ?? t.created_by
    if (!userId) continue
    await notifyTask(db, { type: 'task_due', accountId: t.account_id, userId, task: t })
    sent++
  }
  return sent
}
