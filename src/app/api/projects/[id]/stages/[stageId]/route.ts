// /api/projects/[id]/stages/[stageId] - move a stage along (migration 107).
// POST { action: "start" }: work has started on it.
// POST { action: "done", bill, update?: { body, photos, send } }: the stage
//   is finished; bills its share and sends the owner an update.
// POST { action: "bill" }: bill a finished stage that was not billed.
// POST { action: "reopen" }: undo "done" (the bill, if any, stays).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { billStage, completeStage, loadProject } from '@/lib/projects/projects'
import { syncStageTasks } from '@/lib/projects/stage-tasks'

import { parsePhotos } from '@/lib/projects/photos'

type Ctx = { params: Promise<{ id: string; stageId: string }> }

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id, stageId } = await params
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    const loaded = await loadProject(db, accountId, id)
    const stage = loaded?.stages.find((s) => s.id === stageId)
    if (!loaded || !stage) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const now = new Date().toISOString()

    if (b.action === 'start') {
      if (stage.status !== 'pending') return NextResponse.json({ ok: true })
      await db.from('project_stages').update({ status: 'in_progress', started_at: now }).eq('id', stageId)
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'reopen') {
      await db.from('project_stages').update({ status: 'in_progress', done_at: null }).eq('id', stageId)
      if (loaded.project.status === 'completed') await db.from('projects').update({ status: 'active', updated_at: now }).eq('id', id)
      await syncStageTasks(db, accountId, userId, id, stageId)
      return NextResponse.json({ ok: true })
    }
    if (b.action === 'bill') {
      if (stage.status !== 'done') return NextResponse.json({ error: 'Mark the stage done first.' }, { status: 400 })
      const bill = await billStage(db, accountId, userId, loaded.project, loaded.stages, stageId, { send: b.send_bill !== false })
      return NextResponse.json({ bill })
    }
    if (b.action === 'done') {
      const u = (b.update ?? null) as Record<string, unknown> | null
      let update: { body: string; photos: string[]; send: boolean } | null = null
      if (u && typeof u.body === 'string' && u.body.trim()) {
        const photos = parsePhotos(u.photos, accountId)
        if ('error' in photos) return NextResponse.json({ error: photos.error }, { status: 400 })
        update = { body: u.body.trim().slice(0, 1000), photos: photos.urls, send: u.send !== false }
      }
      const res = await completeStage(db, accountId, userId, id, stageId, { bill: b.bill !== false, sendBill: b.send_bill !== false, update })
      if ('error' in res) return NextResponse.json({ error: res.error }, { status: 404 })
      return NextResponse.json(res)
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
