// ============================================================
// /api/email/uploads (migration 078)
//   POST { filename, size }  > { path, token }   (agent+)
//   A one-time upload slot in the private bucket for a file to attach
//   to an outgoing email. The browser uploads straight to storage with
//   the token (so big files skip the 4.5 MB serverless body limit), then
//   passes `path` to /api/email/send.
// ============================================================

import { randomUUID } from 'node:crypto'

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { safeFilename } from '@/lib/email/mailbox'
import { MAX_OUTGOING_ATTACHMENT_BYTES, outgoingUploadPrefix } from '@/lib/email/store'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

/** The private bucket's own per-file limit (migration 068). */
const MAX_FILE_BYTES = 16 * 1024 * 1024

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const filename = safeFilename(String(body.filename ?? 'file'))
    const size = Number(body.size ?? 0)
    if (!Number.isFinite(size) || size <= 0) return NextResponse.json({ error: 'Empty file.' }, { status: 400 })
    if (size > Math.min(MAX_FILE_BYTES, MAX_OUTGOING_ATTACHMENT_BYTES)) {
      return NextResponse.json({ error: 'Files can be up to 16 MB each.' }, { status: 400 })
    }

    const path = `${outgoingUploadPrefix(accountId)}${randomUUID()}/${filename}`
    const { data, error } = await supabaseAdmin().storage.from(PRIVATE_FILES_BUCKET).createSignedUploadUrl(path)
    if (error || !data) return NextResponse.json({ error: 'Could not prepare the upload.' }, { status: 500 })
    return NextResponse.json({ path: data.path, token: data.token, bucket: PRIVATE_FILES_BUCKET })
  } catch (err) {
    return toErrorResponse(err)
  }
}
