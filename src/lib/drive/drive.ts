/**
 * Documents (migration 118): folders, files and sharing links.
 * Pure, safe in the browser.
 */

export interface DriveFolder {
  id: string
  parent_id: string | null
  name: string
}

export interface DriveFile {
  id: string
  folder_id: string | null
  contact_id: string | null
  name: string
  path: string
  size_bytes: number
  uploaded_by: string | null
  created_at: string
}

export interface DriveShare {
  id: string
  token: string
  file_id: string | null
  folder_id: string | null
  project_file_id: string | null
  expires_at: string
  revoked_at: string | null
  created_by: string | null
  created_at: string
  opens: number
}

export const SHARE_DAYS = [1, 7, 30, 90] as const

export type ShareState = 'active' | 'expired' | 'off'

export function shareState(share: Pick<DriveShare, 'expires_at' | 'revoked_at'>, now = new Date()): ShareState {
  if (share.revoked_at) return 'off'
  return new Date(share.expires_at).getTime() > now.getTime() ? 'active' : 'expired'
}

/** The folder and everything inside it, at any depth. */
export function subtreeIds(folders: DriveFolder[], rootId: string): Set<string> {
  const ids = new Set([rootId])
  for (let grew = true; grew; ) {
    grew = false
    for (const f of folders) {
      if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) {
        ids.add(f.id)
        grew = true
      }
    }
  }
  return ids
}

/** A folder can not move into itself or one of its own subfolders. */
export function canMoveFolder(folders: DriveFolder[], id: string, newParent: string | null): boolean {
  if (!newParent) return true
  return folders.some((f) => f.id === newParent) && !subtreeIds(folders, id).has(newParent)
}

/** The folders from the top down to this one. */
export function folderTrail(folders: DriveFolder[], id: string | null): DriveFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const trail: DriveFolder[] = []
  const seen = new Set<string>()
  for (let f = id ? byId.get(id) : undefined; f && !seen.has(f.id); f = f.parent_id ? byId.get(f.parent_id) : undefined) {
    seen.add(f.id)
    trail.unshift(f)
  }
  return trail
}

export const folderPath = (folders: DriveFolder[], id: string | null) =>
  folderTrail(folders, id)
    .map((f) => f.name)
    .join(' / ')

export function cleanName(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
