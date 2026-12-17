// ============================================================
// Serves a private stored file from the CRM's own address, so the
// browser never shows (or keeps) a Supabase storage link.
//
// The file is fetched through a short-lived signed link on the server
// and streamed back. Range requests are passed on, so audio and video
// can still seek.
// ============================================================

import { supabaseServiceRole } from '@/lib/supabase/admin'

import { PRIVATE_FILES_BUCKET } from './private-files'

const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']

/** "a/b/INV-26-27-0004.pdf" -> "INV-26-27-0004.pdf" */
export function fileNameOf(path: string): string {
  return path.split('/').pop() || 'file'
}

/**
 * The name to show for a stored inbound file: drops the media id the
 * webhook puts in front ("1594166589142791-Report.docx" > "Report.docx").
 */
export function displayFileName(path: string): string {
  const name = fileNameOf(path)
  const stripped = name.replace(/^\d{10,}-/, '')
  return stripped || name
}

/**
 * Whether a browser can show this file in a tab. Anything else (Word,
 * Excel, zip...) is sent as a download, or the tab opens blank.
 */
export function browserCanShow(contentType: string | null, name: string): boolean {
  const type = (contentType ?? '').split(';')[0].trim().toLowerCase()
  if (type) {
    if (type === 'application/pdf') return true
    if (/^(image|audio|video)\//.test(type)) return type !== 'image/svg+xml'
    if (type === 'text/plain') return true
    if (type !== 'application/octet-stream') return false
  }
  return /\.(pdf|png|jpe?g|gif|webp|mp3|ogg|m4a|mp4|webm|txt)$/i.test(name)
}

/** Content-Disposition with a plain fallback and a UTF-8 name. */
export function contentDisposition(name: string, download: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]+/g, '-').replace(/["\\]/g, '')
  return `${download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

export async function serveStoredFile(
  request: Request,
  objectPath: string,
  opts: { filename?: string; download?: boolean; headers?: Record<string, string> } = {},
): Promise<Response> {
  const extra = { 'Cache-Control': 'private, no-store', ...(opts.headers ?? {}) }
  const { data, error } = await supabaseServiceRole().storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(objectPath, 60)
  if (error || !data?.signedUrl) {
    return Response.json({ error: 'File not found' }, { status: 404, headers: extra })
  }
  const range = request.headers.get('range')
  const upstream = await fetch(data.signedUrl, { headers: range ? { range } : {}, cache: 'no-store' })
  if (!upstream.ok || !upstream.body) {
    return Response.json({ error: 'File not found' }, { status: upstream.status === 416 ? 416 : 404, headers: extra })
  }
  const headers = new Headers(extra)
  for (const h of PASS_HEADERS) {
    const v = upstream.headers.get(h)
    if (v) headers.set(h, v)
  }
  const name = opts.filename ?? displayFileName(objectPath)
  const download = opts.download === true || !browserCanShow(upstream.headers.get('content-type'), name)
  headers.set('Content-Disposition', contentDisposition(name, download))
  headers.set('X-Content-Type-Options', 'nosniff')
  return new Response(upstream.body, { status: upstream.status, headers })
}
