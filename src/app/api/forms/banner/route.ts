// ============================================================
// /api/forms/banner - the picture at the top of every WhatsApp form.
//   GET     the image (any member); ?fallback=1 returns the invoice
//           logo when there is no banner. 404 when there is neither.
//   PUT     multipart "file", PNG or JPEG (admin+). The browser shrinks
//           it first so it stays small enough for WhatsApp.
//   DELETE  remove it (admin+)
// Kept in the private customer-files bucket, never a public link.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { BANNER_MAX_BYTES, bannerPath, loadBanner } from '@/lib/forms/banner'
import { imageType, loadLogo } from '@/lib/invoices/issue'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  try {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    let bytes = await loadBanner(db, accountId)
    let source = 'banner'
    if (!bytes && new URL(request.url).searchParams.get('fallback')) {
      bytes = await loadLogo(db, accountId)
      source = 'logo'
    }
    if (!bytes) return NextResponse.json({ error: 'No banner yet.' }, { status: 404, headers: NO_STORE })
    return new NextResponse(Buffer.from(bytes), {
      headers: { 'Content-Type': imageType(bytes)!, 'X-Image-Source': source, ...NO_STORE },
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
    if (file.size > BANNER_MAX_BYTES) {
      return NextResponse.json({ error: 'The image is too big.' }, { status: 400 })
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = imageType(bytes)
    if (!type) return NextResponse.json({ error: 'Use a PNG or JPG image.' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .storage.from(PRIVATE_FILES_BUCKET)
      .upload(bannerPath(accountId), bytes, { contentType: type, upsert: true })
    if (error) {
      console.error('[forms] banner upload failed:', error)
      return NextResponse.json({ error: 'Could not save the banner.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    await supabaseAdmin().storage.from(PRIVATE_FILES_BUCKET).remove([bannerPath(accountId)])
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
