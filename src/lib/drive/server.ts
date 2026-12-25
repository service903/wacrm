/**
 * Documents (migration 118), server side. Every call takes the account
 * so nothing crosses between businesses.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { contactSearchFilter } from '@/lib/contacts/search-filter'

import { folderPath, shareState, subtreeIds, type DriveFile, type DriveFolder, type DriveShare } from './drive'

export const FILE_COLUMNS = 'id, folder_id, contact_id, name, path, size_bytes, uploaded_by, created_at'
export const SHARE_COLUMNS = 'id, token, file_id, folder_id, project_file_id, expires_at, revoked_at, created_by, created_at, opens'

export async function loadFolders(db: SupabaseClient, accountId: string): Promise<DriveFolder[] | null> {
  const { data, error } = await db.from('drive_folders').select('id, parent_id, name').eq('account_id', accountId).order('name').limit(2000)
  return error ? null : ((data ?? []) as DriveFolder[])
}

/** A search hit: a document, or a file kept elsewhere in the CRM. */
export interface SearchHit {
  source: 'document' | 'project' | 'customer' | 'library'
  id: string
  name: string
  url: string | null
  /** Where it is: folder path, project name or checklist. */
  where: string
  contact_id: string | null
  created_at: string
}

export interface SearchInput {
  q: string
  folderId: string | null
  from: string | null
  to: string | null
}

const LIMIT = 100
const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&')

/**
 * Files whose name, contact or folder matches, between two dates (India
 * time). With a folder chosen, only documents inside it are looked at.
 */
export async function searchFiles(
  db: SupabaseClient,
  accountId: string,
  folders: DriveFolder[],
  input: SearchInput,
  privateUrl: (path: string) => string,
): Promise<SearchHit[]> {
  const q = input.q.trim().toLowerCase()
  const fromIso = input.from ? new Date(`${input.from}T00:00:00+05:30`).toISOString() : null
  const toIso = input.to ? new Date(`${input.to}T23:59:59.999+05:30`).toISOString() : null

  let contactIds: string[] = []
  const contactFilter = q ? contactSearchFilter(input.q) : null
  if (contactFilter) {
    const { data } = await db.from('contacts').select('id').eq('account_id', accountId).or(contactFilter).limit(50)
    contactIds = ((data ?? []) as { id: string }[]).map((c) => c.id)
  }
  const inside = input.folderId ? subtreeIds(folders, input.folderId) : null
  const namedFolders = q ? folders.filter((f) => f.name.toLowerCase().includes(q)).map((f) => f.id) : []
  const matchedFolders = [...new Set(namedFolders.flatMap((id) => [...subtreeIds(folders, id)]))]

  // Documents: by name, by contact, or by sitting in a matching folder.
  const documents = () => {
    let query = db.from('drive_files').select(FILE_COLUMNS).eq('account_id', accountId)
    if (inside) query = query.in('folder_id', [...inside])
    if (fromIso) query = query.gte('created_at', fromIso)
    if (toIso) query = query.lte('created_at', toIso)
    return query.order('created_at', { ascending: false }).limit(LIMIT)
  }
  const asked = [documents().ilike('name', `%${escapeLike(input.q.trim())}%`)]
  if (contactIds.length) asked.push(documents().in('contact_id', contactIds))
  if (matchedFolders.length) asked.push(documents().in('folder_id', matchedFolders))
  const found = new Map<string, DriveFile>()
  for (const res of await Promise.all(asked)) for (const f of (res.data ?? []) as DriveFile[]) found.set(f.id, f)
  const hits: SearchHit[] = [...found.values()].map((f) => ({
    source: 'document',
    id: f.id,
    name: f.name,
    url: privateUrl(f.path),
    where: folderPath(folders, f.folder_id),
    contact_id: f.contact_id,
    created_at: f.created_at,
  }))
  if (inside) return sortHits(hits)

  const match = (name: string, contactId: string | null, where: string) =>
    !q || name.toLowerCase().includes(q) || where.toLowerCase().includes(q) || Boolean(contactId && contactIds.includes(contactId))
  const between = (at: string) => (!fromIso || at >= fromIso) && (!toIso || at <= toIso)

  // Files kept with a project, on a customer's checklist, or in the library.
  const [projectFiles, items, library] = await Promise.all([
    db.from('project_files').select('id, name, path, created_at, project:projects(name, contact_id)').eq('account_id', accountId).order('created_at', { ascending: false }).limit(1000),
    db
      .from('deal_checklist_items')
      .select('id, label, file_name, file_url, received_at, list:deal_checklists(name, deal:deals(contact_id))')
      .eq('account_id', accountId)
      .eq('status', 'received')
      .not('file_url', 'is', null)
      .order('received_at', { ascending: false })
      .limit(1000),
    db.from('quick_replies').select('id, filename, media_url, created_at').eq('account_id', accountId).eq('kind', 'document').limit(500),
  ])

  type ProjectHit = { id: string; name: string; path: string; created_at: string; project: { name: string; contact_id: string | null } | null }
  for (const f of (projectFiles.data ?? []) as unknown as ProjectHit[]) {
    const where = f.project?.name ?? ''
    const contactId = f.project?.contact_id ?? null
    if (match(f.name, contactId, where) && between(new Date(f.created_at).toISOString())) {
      hits.push({ source: 'project', id: f.id, name: f.name, url: privateUrl(f.path), where, contact_id: contactId, created_at: f.created_at })
    }
  }
  type ItemHit = { id: string; label: string; file_name: string | null; file_url: string; received_at: string | null; list: { name: string; deal: { contact_id: string | null } | null } | null }
  for (const i of (items.data ?? []) as unknown as ItemHit[]) {
    const where = [i.list?.name, i.label].filter(Boolean).join(' / ')
    const contactId = i.list?.deal?.contact_id ?? null
    const name = i.file_name || i.label
    const at = i.received_at ?? ''
    if (match(name, contactId, where) && between(at ? new Date(at).toISOString() : '')) {
      hits.push({ source: 'customer', id: i.id, name, url: i.file_url, where, contact_id: contactId, created_at: at })
    }
  }
  for (const r of (library.data ?? []) as { id: string; filename: string; media_url: string; created_at: string }[]) {
    if (match(r.filename, null, '') && between(new Date(r.created_at).toISOString())) {
      hits.push({ source: 'library', id: r.id, name: r.filename, url: r.media_url, where: '', contact_id: null, created_at: r.created_at })
    }
  }
  return sortHits(hits)
}

const sortHits = (hits: SearchHit[]) => hits.sort((a, b) => Date.parse(b.created_at || '0') - Date.parse(a.created_at || '0')).slice(0, 200)

export interface SharedFile {
  id: string
  name: string
  path: string
  size_bytes: number
  /** Subfolder path inside a shared folder. */
  where: string
}

export interface OpenShare {
  share: DriveShare & { account_id: string }
  title: string
  isFolder: boolean
  files: SharedFile[]
}

/** What a sharing link shows now, or null when it is unknown, ended or switched off. */
export async function openShare(db: SupabaseClient, token: string): Promise<OpenShare | null> {
  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) return null
  const { data } = await db.from('drive_shares').select(`${SHARE_COLUMNS}, account_id`).eq('token', token).maybeSingle()
  const share = data as (DriveShare & { account_id: string }) | null
  if (!share || shareState(share) !== 'active') return null

  if (share.folder_id) {
    const folders = await loadFolders(db, share.account_id)
    const root = folders?.find((f) => f.id === share.folder_id)
    if (!folders || !root) return null
    const { data: rows } = await db
      .from('drive_files')
      .select(FILE_COLUMNS)
      .eq('account_id', share.account_id)
      .in('folder_id', [...subtreeIds(folders, root.id)])
      .order('name')
      .limit(500)
    const prefix = folderPath(folders, root.id)
    return {
      share,
      title: root.name,
      isFolder: true,
      files: ((rows ?? []) as DriveFile[]).map((f) => ({
        id: f.id,
        name: f.name,
        path: f.path,
        size_bytes: Number(f.size_bytes),
        where: folderPath(folders, f.folder_id).slice(prefix.length).replace(/^ \/ /, ''),
      })),
    }
  }

  const table = share.file_id ? 'drive_files' : 'project_files'
  const { data: row } = await db
    .from(table)
    .select('id, name, path, size_bytes')
    .eq('id', (share.file_id ?? share.project_file_id)!)
    .eq('account_id', share.account_id)
    .maybeSingle()
  const file = row as { id: string; name: string; path: string; size_bytes: number } | null
  if (!file) return null
  return { share, title: file.name, isFolder: false, files: [{ ...file, size_bytes: Number(file.size_bytes), where: '' }] }
}
