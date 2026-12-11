// ============================================================
// /api/sign/[token]  PUBLIC e-sign API (migration 089). No login: the
// long random token in the link is the key.
//   GET   ?copy=signed  the signed PDF once signed, else the document
//         (a short lived download link)
//   POST  { action: "sign", name, signature: PNG data URL, agree: true }
//         { action: "decline", reason? }
// ============================================================

import { NextResponse } from 'next/server'

import { cleanSignerName, declineRequest, loadSignRequest, parseSignaturePng, signRequest } from '@/lib/esign/esign'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ token: string }> }

const NO_STORE = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export async function GET(request: Request, { params }: Ctx) {
  const limit = checkRateLimit(`sign-pdf:${getClientIp(request)}`, { limit: 30, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const db = supabaseAdmin()
  const req = await loadSignRequest(db, token)
  if (!req) return NextResponse.json({ error: 'This link is not valid.' }, { status: 404, headers: NO_STORE })
  const wantSigned = new URL(request.url).searchParams.get('copy') === 'signed'
  const path = wantSigned && req.signed_path ? req.signed_path : req.source_path
  const name = `${req.title.replace(/[^\p{L}\p{N} _-]+/gu, '-')}${wantSigned && req.signed_path ? ' (signed)' : ''}.pdf`
  const { data, error } = await db.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(path, 600, { download: name })
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: 'The document could not be opened. Please try again.' }, { status: 500, headers: NO_STORE })
  }
  return NextResponse.redirect(data.signedUrl, { headers: NO_STORE })
}

export async function POST(request: Request, { params }: Ctx) {
  const limit = checkRateLimit(`sign:${getClientIp(request)}`, { limit: 10, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const db = supabaseAdmin()
  const req = await loadSignRequest(db, token)
  if (!req) return NextResponse.json({ error: 'This link is not valid any more.' }, { status: 404, headers: NO_STORE })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  // Hidden field people never fill in; bots do.
  if (typeof body?.company === 'string' && body.company.trim()) return NextResponse.json({ ok: true }, { headers: NO_STORE })

  if (body?.action === 'decline') {
    await declineRequest(db, req, typeof body.reason === 'string' ? body.reason : null)
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  }
  if (body?.action !== 'sign') return NextResponse.json({ error: 'Unknown action.' }, { status: 400, headers: NO_STORE })
  if (body.agree !== true) return NextResponse.json({ error: 'Please tick the box to confirm you agree.' }, { status: 400, headers: NO_STORE })
  const name = cleanSignerName(body.name)
  if (!name) return NextResponse.json({ error: 'Please type your full name.' }, { status: 400, headers: NO_STORE })
  const signature = parseSignaturePng(body.signature)
  if (!signature) return NextResponse.json({ error: 'Please draw your signature in the box.' }, { status: 400, headers: NO_STORE })

  try {
    const problem = await signRequest(db, req, {
      name,
      signature,
      ip: getClientIp(request) || null,
      userAgent: request.headers.get('user-agent'),
    })
    if (problem) return NextResponse.json({ error: problem }, { status: 400, headers: NO_STORE })
    return NextResponse.json({ ok: true }, { headers: NO_STORE })
  } catch (err) {
    console.error('[esign] signing failed:', err)
    return NextResponse.json({ error: 'Signing failed. Please try again.' }, { status: 500, headers: NO_STORE })
  }
}
