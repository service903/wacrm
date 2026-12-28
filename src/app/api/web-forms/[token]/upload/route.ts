// /api/web-forms/[token]/upload   PUBLIC
//   POST { field, filename, size }  > a one-time slot in the private
//   bucket for one file of this form.

import { randomUUID } from 'node:crypto'

import { NextResponse } from 'next/server'

import { safeFilename } from '@/lib/email/mailbox'
import { allFields, UPLOAD_TYPES } from '@/lib/forms/definition'
import { acceptedFile, WEB_MAX_FILE_BYTES, webFilePrefix } from '@/lib/forms/web'
import { loadWebForm } from '@/lib/forms/web-server'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const token = (await params).token
  const limit = checkRateLimit(`webform-up:${getClientIp(request)}`, { limit: 30, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  // And for the form as a whole, whoever is uploading.
  const perForm = checkRateLimit(`webform-up-form:${token}`, { limit: 200, windowMs: 60 * 60_000 })
  if (!perForm.success) return rateLimitResponse(perForm)
  const page = await loadWebForm(token)
  if (!page) return NextResponse.json({ error: 'This form is not available.' }, { status: 404 })

  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
  const field = allFields(page.form.definition).find((f) => f.key === b.field && UPLOAD_TYPES.has(f.type))
  const filename = safeFilename(String(b.filename ?? 'file'))
  const size = Number(b.size ?? 0)
  if (!field || !Number.isFinite(size) || size <= 0) return NextResponse.json({ error: 'Could not attach the file.' }, { status: 400 })
  if (size > WEB_MAX_FILE_BYTES) return NextResponse.json({ error: 'Each file can be up to 10 MB.' }, { status: 400 })
  if (!acceptedFile(field, filename)) return NextResponse.json({ error: 'This file type is not accepted.' }, { status: 400 })

  const path = `${webFilePrefix(page.form.account_id)}${randomUUID()}/${filename}`
  const { data, error } = await page.db.storage.from(PRIVATE_FILES_BUCKET).createSignedUploadUrl(path)
  if (error || !data) return NextResponse.json({ error: 'Could not attach the file.' }, { status: 500 })
  return NextResponse.json({ path: data.path, token: data.token, bucket: PRIVATE_FILES_BUCKET })
}
