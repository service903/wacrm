// ============================================================
// /api/docs/[token]  PUBLIC document upload (migration 087). No login:
// the long random token in the link is the key.
//   POST multipart { item_id, file }  one PDF or photo, up to 10 MB.
//        Stored privately; the item is ticked off and, when it was the
//        last one, the team is told.
// ============================================================

import { NextResponse } from 'next/server'

import { DOC_MAX_BYTES, saveDocumentFile, sniffDocType } from '@/lib/documents/checklists'
import { loadUploadList } from '@/lib/documents/upload-page'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ token: string }> }

const NO_STORE = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export async function POST(request: Request, { params }: Ctx) {
  const limit = checkRateLimit(`docs-upload:${getClientIp(request)}`, { limit: 40, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const db = supabaseAdmin()
  const list = await loadUploadList(db, token)
  if (!list) return NextResponse.json({ error: 'This link is not valid any more.' }, { status: 404, headers: NO_STORE })

  const length = Number(request.headers.get('content-length') ?? 0)
  if (length > DOC_MAX_BYTES + 64 * 1024) {
    return NextResponse.json({ error: 'The file is too large. The limit is 10 MB.' }, { status: 413, headers: NO_STORE })
  }
  const form = await request.formData().catch(() => null)
  if (!form) return NextResponse.json({ error: 'Please choose a file.' }, { status: 400, headers: NO_STORE })
  // Hidden field people never fill in; bots do.
  const trap = form.get('company')
  if (typeof trap === 'string' && trap.trim()) return NextResponse.json({ ok: true }, { headers: NO_STORE })

  const itemId = form.get('item_id')
  const file = form.get('file')
  if (typeof itemId !== 'string' || !(file instanceof File)) {
    return NextResponse.json({ error: 'Please choose a file.' }, { status: 400, headers: NO_STORE })
  }
  if (file.size === 0) return NextResponse.json({ error: 'The file is empty.' }, { status: 400, headers: NO_STORE })
  if (file.size > DOC_MAX_BYTES) {
    return NextResponse.json({ error: 'The file is too large. The limit is 10 MB.' }, { status: 413, headers: NO_STORE })
  }
  const { data: item } = await db
    .from('deal_checklist_items')
    .select('id, checklist_id, label, account_id')
    .eq('id', itemId)
    .eq('checklist_id', list.id)
    .maybeSingle()
  if (!item) return NextResponse.json({ error: 'This document is no longer on the list.' }, { status: 404, headers: NO_STORE })

  const bytes = new Uint8Array(await file.arrayBuffer())
  const mime = sniffDocType(bytes)
  if (!mime) {
    return NextResponse.json({ error: 'Please upload a PDF or a photo (JPG, PNG, HEIC).' }, { status: 415, headers: NO_STORE })
  }
  try {
    await saveDocumentFile(db, item as { id: string; checklist_id: string; label: string; account_id: string }, { bytes, mime, name: file.name }, 'upload')
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[docs] upload failed:', err)
    return NextResponse.json({ error: 'The upload failed. Please try again.' }, { status: 500, headers: NO_STORE })
  }
}
