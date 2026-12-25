// /api/drive - the Documents page (migration 118).
// GET ?folder=<id>: folders, the folder's files and the sharing links.
// GET ?q=&folder=&from=&to=: search across the CRM's files.
// POST { action: "folder" | "sign" | "add" }      (agent+)
// PATCH { kind: "file" | "folder", id, name?, folder_id?, contact_id? }
// DELETE ?file=<id> or ?folder=<id> (empty only)  (agent+)

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { canMoveFolder, cleanName, type DriveFile, type DriveShare } from '@/lib/drive/drive'
import { FILE_COLUMNS, loadFolders, searchFiles, SHARE_COLUMNS } from '@/lib/drive/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { PRIVATE_FILES_BUCKET, privateFileUrl } from '@/lib/storage/private-files'
import { buildMediaPath, MEDIA_MAX_BYTES } from '@/lib/storage/upload-media'
import { uuidOrNull } from '@/lib/tasks/tasks'

const NOT_READY = 'Could not load documents. Has migration 118 been run in Supabase?'
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const notFound = () => bad('Not found', 404)
const date = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const db = supabaseAdmin()
    const folders = await loadFolders(db, accountId)
    if (!folders) return bad(NOT_READY, 500)
    const folderId = uuidOrNull(url.searchParams.get('folder'))
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100)
    const from = date(url.searchParams.get('from'))
    const to = date(url.searchParams.get('to'))

    const [{ data: shareRows }, { data: team }] = await Promise.all([
      db.from('drive_shares').select(SHARE_COLUMNS).eq('account_id', accountId).order('created_at', { ascending: false }).limit(500),
      db.from('profiles').select('user_id, full_name, email').eq('account_id', accountId),
    ])

    let files: DriveFile[] = []
    let hits = null
    if (q || from || to) {
      hits = await searchFiles(db, accountId, folders, { q, folderId, from, to }, privateFileUrl)
    } else {
      let query = db.from('drive_files').select(FILE_COLUMNS).eq('account_id', accountId)
      query = folderId ? query.eq('folder_id', folderId) : query.is('folder_id', null)
      const { data } = await query.order('created_at', { ascending: false }).limit(500)
      files = (data ?? []) as DriveFile[]
    }

    const contactIds = [...new Set([...files, ...(hits ?? [])].map((f) => f.contact_id).filter(Boolean))] as string[]
    const { data: contacts } = contactIds.length
      ? await db.from('contacts').select('id, name, phone').eq('account_id', accountId).in('id', contactIds)
      : { data: [] }

    return NextResponse.json({
      folders,
      files,
      hits,
      shares: (shareRows ?? []) as DriveShare[],
      contacts: Object.fromEntries(((contacts ?? []) as { id: string; name: string | null; phone: string | null }[]).map((c) => [c.id, c.name || c.phone || ''])),
      members: Object.fromEntries(((team ?? []) as { user_id: string; full_name: string | null; email: string | null }[]).map((m) => [m.user_id, m.full_name || m.email || ''])),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    const folders = await loadFolders(db, accountId)
    if (!folders) return bad(NOT_READY, 500)
    const folderId = uuidOrNull(b.folder_id)
    if (folderId && !folders.some((f) => f.id === folderId)) return notFound()

    if (b.action === 'folder') {
      const name = cleanName(b.name, 80)
      if (!name) return bad('Give the folder a name.')
      const { error } = await db.from('drive_folders').insert({ account_id: accountId, parent_id: folderId, name, created_by: userId })
      if (error) return bad('Could not make the folder.', 500)
      return NextResponse.json({ ok: true })
    }

    const name = cleanName(b.name, 200)
    const size = Number(b.size)
    if (!name) return bad('The file has no name.')
    if (!(size > 0) || size > MEDIA_MAX_BYTES) return bad('A file can be up to 16 MB.')

    if (b.action === 'sign') {
      const path = buildMediaPath(accountId, name, Date.now(), 'drive')
      const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUploadUrl(path)
      if (error || !data) return bad('Could not start the upload.', 500)
      return NextResponse.json({ path, token: data.token })
    }
    if (b.action === 'add') {
      const path = typeof b.path === 'string' ? b.path : ''
      if (!path.startsWith(`account-${accountId}/drive/`) || path.includes('..')) return notFound()
      const contactId = uuidOrNull(b.contact_id)
      if (contactId) {
        const { data } = await db.from('contacts').select('id').eq('id', contactId).eq('account_id', accountId).maybeSingle()
        if (!data) return notFound()
      }
      const { error } = await db
        .from('drive_files')
        .insert({ account_id: accountId, folder_id: folderId, contact_id: contactId, name, path, size_bytes: size, uploaded_by: userId })
      if (error) return bad('Could not save the file.', 500)
      return NextResponse.json({ ok: true })
    }
    return bad('Unknown action')
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = uuidOrNull(b.id)
    if (!id || (b.kind !== 'file' && b.kind !== 'folder')) return notFound()
    const db = supabaseAdmin()
    const folders = await loadFolders(db, accountId)
    if (!folders) return bad(NOT_READY, 500)
    const isFolder = b.kind === 'folder'
    const update: Record<string, unknown> = {}

    if ('name' in b) {
      const name = cleanName(b.name, isFolder ? 80 : 200)
      if (!name) return bad('Give it a name.')
      update.name = name
    }
    if ('folder_id' in b) {
      const to = uuidOrNull(b.folder_id)
      if (to && !folders.some((f) => f.id === to)) return notFound()
      if (isFolder) {
        if (!canMoveFolder(folders, id, to)) return bad('A folder can not move into itself.')
        update.parent_id = to
      } else {
        update.folder_id = to
      }
    }
    if ('contact_id' in b && !isFolder) {
      const contactId = uuidOrNull(b.contact_id)
      if (contactId) {
        const { data } = await db.from('contacts').select('id').eq('id', contactId).eq('account_id', accountId).maybeSingle()
        if (!data) return notFound()
      }
      update.contact_id = contactId
    }
    if (!Object.keys(update).length) return bad('Nothing to change.')

    const { data, error } = await db.from(isFolder ? 'drive_folders' : 'drive_files').update(update).eq('id', id).eq('account_id', accountId).select('id').maybeSingle()
    if (error) return bad('Could not save.', 500)
    return data ? NextResponse.json({ ok: true }) : notFound()
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const url = new URL(request.url)
    const db = supabaseAdmin()
    const folderId = uuidOrNull(url.searchParams.get('folder'))
    if (folderId) {
      // The database refuses while anything is still inside.
      const { data, error } = await db.from('drive_folders').delete().eq('id', folderId).eq('account_id', accountId).select('id').maybeSingle()
      if (error) return bad('Empty the folder first: move or delete what is inside.', 409)
      return data ? NextResponse.json({ ok: true }) : notFound()
    }
    const fileId = uuidOrNull(url.searchParams.get('file'))
    if (!fileId) return notFound()
    const { data } = await db.from('drive_files').delete().eq('id', fileId).eq('account_id', accountId).select('path').maybeSingle()
    if (!data) return notFound()
    await db.storage.from(PRIVATE_FILES_BUCKET).remove([(data as { path: string }).path])
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
