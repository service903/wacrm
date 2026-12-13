// ============================================================
// /api/invoices/signature - the signature printed on invoices.
//   GET     the image (any member), 404 when there is none
//   PUT     multipart "file", PNG or JPEG up to 1 MB (admin+)
//   DELETE  remove it (admin+)
// Kept in the private customer-files bucket, never a public link.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { forgetStoredPdfs, imageType, loadSignature, SIGNATURE_MAX_BYTES, signaturePath } from '@/lib/invoices/issue'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const bytes = await loadSignature(supabaseAdmin(), accountId)
    if (!bytes) return NextResponse.json({ error: 'No signature yet.' }, { status: 404, headers: NO_STORE })
    return new NextResponse(Buffer.from(bytes), {
      headers: { 'Content-Type': imageType(bytes)!, ...NO_STORE },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const form = await request.formData().catch(() => null)
    const file = form?.get('file')
    if (!(file instanceof Blob)) return NextResponse.json({ error: 'Choose an image.' }, { status: 400 })
    if (file.size > SIGNATURE_MAX_BYTES) {
      return NextResponse.json({ error: 'The image must be 1 MB or smaller.' }, { status: 400 })
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = imageType(bytes)
    if (!type) return NextResponse.json({ error: 'Use a PNG or JPG image.' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .storage.from(PRIVATE_FILES_BUCKET)
      .upload(signaturePath(accountId), bytes, { contentType: type, upsert: true })
    if (error) {
      console.error('[invoices] signature upload failed:', error)
      return NextResponse.json({ error: 'Could not save the signature.' }, { status: 500 })
    }
    await forgetStoredPdfs(supabaseAdmin(), accountId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    await supabaseAdmin().storage.from(PRIVATE_FILES_BUCKET).remove([signaturePath(accountId)])
    await forgetStoredPdfs(supabaseAdmin(), accountId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
