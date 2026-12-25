// /api/projects/[id]/files - the Files tab of a project (migration 117).
// POST { action: "sign", name, size }: a one time upload link (agent+).
// POST { action: "add", path, name, size }: record the uploaded file.
// DELETE ?file=<id>: remove it (agent+).
// Files sit in the private bucket, so only the business can open them.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { buildMediaPath, MEDIA_MAX_BYTES } from '@/lib/storage/upload-media'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

type Ctx = { params: Promise<{ id: string }> }

async function ownProject(id: string, accountId: string): Promise<boolean> {
  const { data } = await supabaseAdmin().from('projects').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
  return Boolean(data)
}

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function POST(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    if (!(await ownProject(id, accountId))) return notFound()
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const name = typeof b.name === 'string' ? b.name.trim().slice(0, 200) : ''
    const size = Number(b.size)
    if (!name) return NextResponse.json({ error: 'The file has no name.' }, { status: 400 })
    if (!(size > 0) || size > MEDIA_MAX_BYTES) return NextResponse.json({ error: 'A file can be up to 16 MB.' }, { status: 400 })
    const db = supabaseAdmin()
    const folder = `projects/${id}`

    if (b.action === 'sign') {
      const path = buildMediaPath(accountId, name, Date.now(), folder)
      const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUploadUrl(path)
      if (error || !data) return NextResponse.json({ error: 'Could not start the upload.' }, { status: 500 })
      return NextResponse.json({ path, token: data.token })
    }
    if (b.action === 'add') {
      const path = typeof b.path === 'string' ? b.path : ''
      // Only a file uploaded for this project of this business.
      if (!path.startsWith(`account-${accountId}/${folder}/`) || path.includes('..')) return notFound()
      const { error } = await db.from('project_files').insert({ account_id: accountId, project_id: id, name, path, size_bytes: size, uploaded_by: userId })
      if (error) return NextResponse.json({ error: 'Could not save the file.' }, { status: 500 })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const fileId = new URL(request.url).searchParams.get('file') ?? ''
    const db = supabaseAdmin()
    const { data } = await db.from('project_files').delete().eq('id', fileId).eq('project_id', id).eq('account_id', accountId).select('path').maybeSingle()
    if (!data) return notFound()
    await db.storage.from(PRIVATE_FILES_BUCKET).remove([(data as { path: string }).path])
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
