// ============================================================
// /api/signatures/[id] - one signing request (migration 089)
//   GET    ?copy=signed|original  opens the PDF (any member)
//   PATCH  { action: "resend" | "cancel" }  (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { sendSignatureRequest } from '@/lib/esign/esign'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Ctx) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { id } = await params
    const { data } = await supabase
      .from('signature_requests')
      .select('title, source_path, signed_path')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    const req = data as { title: string; source_path: string; signed_path: string | null } | null
    if (!req) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const signed = new URL(request.url).searchParams.get('copy') !== 'original' && req.signed_path
    const path = signed ? req.signed_path! : req.source_path
    const { data: link, error } = await supabaseAdmin()
      .storage.from(PRIVATE_FILES_BUCKET)
      .createSignedUrl(path, 300, { download: `${req.title.replace(/[^\p{L}\p{N} _-]+/gu, '-')}${signed ? ' (signed)' : ''}.pdf` })
    if (error || !link?.signedUrl) return NextResponse.json({ error: 'Could not open the PDF.' }, { status: 500 })
    return NextResponse.redirect(link.signedUrl)
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId, role } = await getCurrentAccount()
    if (role === 'viewer') return NextResponse.json({ error: 'You can only view this account.' }, { status: 403 })
    const { id } = await params
    const db = supabaseAdmin()
    const { data } = await db.from('signature_requests').select('id, status').eq('id', id).eq('account_id', accountId).maybeSingle()
    const req = data as { id: string; status: string } | null
    if (!req) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (req.status !== 'pending') return NextResponse.json({ error: 'This request is no longer open.' }, { status: 400 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (body.action === 'cancel') {
      await db.from('signature_requests').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', req.id)
      return NextResponse.json({ ok: true })
    }
    if (body.action === 'resend') {
      const reason = await sendSignatureRequest(db, req.id, userId)
      if (reason) return NextResponse.json({ error: reason }, { status: 400 })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
