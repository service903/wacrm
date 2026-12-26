// /api/expenses/upload
//   POST { filename, size }  > { path, token }   (agent+)
//   A one-time upload slot in the private bucket for a receipt.

import { randomUUID } from 'node:crypto'

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { safeFilename } from '@/lib/email/mailbox'
import { receiptPrefix } from '@/lib/expenses/expenses'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

const MAX_FILE_BYTES = 10 * 1024 * 1024

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const filename = safeFilename(String(body.filename ?? 'receipt'))
    const size = Number(body.size ?? 0)
    if (!Number.isFinite(size) || size <= 0) return NextResponse.json({ error: 'Empty file.' }, { status: 400 })
    if (size > MAX_FILE_BYTES) return NextResponse.json({ error: 'A receipt can be up to 10 MB.' }, { status: 400 })
    if (!/\.(pdf|jpe?g|png|webp|heic)$/i.test(filename)) return NextResponse.json({ error: 'Attach a photo or a PDF.' }, { status: 400 })

    const path = `${receiptPrefix(accountId)}${randomUUID()}/${filename}`
    const { data, error } = await supabaseAdmin().storage.from(PRIVATE_FILES_BUCKET).createSignedUploadUrl(path)
    if (error || !data) return NextResponse.json({ error: 'Could not prepare the upload.' }, { status: 500 })
    return NextResponse.json({ path: data.path, token: data.token, bucket: PRIVATE_FILES_BUCKET })
  } catch (err) {
    return toErrorResponse(err)
  }
}
