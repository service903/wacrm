// /api/share/[token]?file=<id>  PUBLIC download through a sharing link
// (migration 118). No login: the long random token is the key. The link
// is checked on every download, so switching it off stops it at once.

import { NextResponse } from 'next/server'

import { openShare } from '@/lib/drive/server'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { serveStoredFile } from '@/lib/storage/serve-file'

export const dynamic = 'force-dynamic'

const HEADERS = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' }

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const limit = checkRateLimit(`share:${getClientIp(request)}`, { limit: 120, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const open = await openShare(supabaseAdmin(), token)
  const id = new URL(request.url).searchParams.get('file')
  const file = open?.files.find((f) => f.id === id)
  if (!file) return NextResponse.json({ error: 'This link is not valid any more.' }, { status: 404, headers: HEADERS })
  return serveStoredFile(request, file.path, { filename: file.name, headers: HEADERS })
}
