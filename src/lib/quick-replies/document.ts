/**
 * Document quick replies (migration 106): a saved file staff send in one
 * tap. The file sits in the public chat-media bucket under the account's
 * own library folder; only such a file is accepted.
 */

export const LIBRARY_SUBFOLDER = 'library'
export const CAPTION_MAX = 1024

export function libraryPrefix(accountId: string): string {
  return `account-${accountId}/${LIBRARY_SUBFOLDER}/`
}

/** The checked document fields, or an error. */
export function parseDocumentReply(
  body: Record<string, unknown>,
  accountId: string,
  supabaseUrl: string,
): { media_url: string; media_path: string; filename: string; content_text: string | null } | { error: string } {
  const path = typeof body.media_path === 'string' ? body.media_path : ''
  if (!path.startsWith(libraryPrefix(accountId)) || path.includes('..')) return { error: 'Upload the file again.' }
  const base = supabaseUrl.replace(/\/+$/, '')
  const media_url = `${base}/storage/v1/object/public/chat-media/${path}`
  if (typeof body.media_url === 'string' && body.media_url !== media_url) return { error: 'Upload the file again.' }
  const filename = typeof body.filename === 'string' ? body.filename.trim().slice(0, 120) : ''
  if (!filename) return { error: 'The file needs a name.' }
  const caption = typeof body.content_text === 'string' ? body.content_text.trim().slice(0, CAPTION_MAX) : ''
  return { media_url, media_path: path, filename, content_text: caption || null }
}
