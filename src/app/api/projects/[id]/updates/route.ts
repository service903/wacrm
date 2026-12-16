// /api/projects/[id]/updates - progress updates (migration 107).
// POST { body, photos, stage_id?, send }: saves the update and sends it
// to the owner on WhatsApp (agent+). With preview: true it only returns
// what would be sent, for the "Check before sending" window.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { loadProject, postUpdate, previewProjectUpdate } from '@/lib/projects/projects'

import { parsePhotos } from '@/lib/projects/photos'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const body = typeof b.body === 'string' ? b.body.replace(/\r\n/g, '\n').trim().slice(0, 1000) : ''
    if (!body) return NextResponse.json({ error: 'Write what was done, for example "Roof slab concreted today".' }, { status: 400 })
    const photos = parsePhotos(b.photos, accountId)
    if ('error' in photos) return NextResponse.json({ error: photos.error }, { status: 400 })
    const db = supabaseAdmin()
    const loaded = await loadProject(db, accountId, id)
    if (!loaded) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (b.preview === true) {
      try {
        return NextResponse.json({ preview: await previewProjectUpdate(db, accountId, loaded.project, { body, photos: photos.urls }) })
      } catch (err) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not load the preview.' }, { status: 400 })
      }
    }
    const stageId = typeof b.stage_id === 'string' && loaded.stages.some((s) => s.id === b.stage_id) ? b.stage_id : null
    const res = await postUpdate(db, accountId, userId, loaded.project, { body, photos: photos.urls, stageId, send: b.send !== false })
    return NextResponse.json(res)
  } catch (err) {
    return toErrorResponse(err)
  }
}
