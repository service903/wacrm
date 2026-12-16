// ============================================================
// /api/signatures - documents sent for e-signature (migration 089)
//   GET   ?deal_id=...  or  ?quotation_ids=a,b,c   (any member)
//   POST  { kind: "quotation", quotation_id }
//         { kind: "agreement", deal_id, title, body }
//         creates the request and WhatsApps the link (agent+)
//         With preview: true, only returns what would be sent.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { createAgreementSignature, createQuoteSignature, previewSignature, sendSignatureRequest } from '@/lib/esign/esign'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const LIST_COLUMNS = 'id, kind, quotation_id, deal_id, title, status, sent_at, send_error, viewed_at, signed_at, signer_name, signed_path, decline_reason, created_at'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const url = new URL(request.url)
    const dealId = url.searchParams.get('deal_id')
    const quoteIds = (url.searchParams.get('quotation_ids') ?? '').split(',').filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 200)
    let q = supabase.from('signature_requests').select(LIST_COLUMNS).eq('account_id', accountId).neq('status', 'cancelled').order('created_at', { ascending: false })
    if (dealId) q = q.eq('deal_id', dealId)
    else if (quoteIds.length) q = q.in('quotation_id', quoteIds)
    else return NextResponse.json({ signatures: [] })
    const { data, error } = await q.limit(100)
    if (error) return NextResponse.json({ signatures: [], unavailable: true })
    return NextResponse.json({ signatures: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId, role } = await getCurrentAccount()
    if (role === 'viewer') return NextResponse.json({ error: 'You can only view this account.' }, { status: 403 })
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    if (body.preview === true) {
      try {
        const input =
          body.kind === 'quotation' && typeof body.quotation_id === 'string'
            ? { kind: 'quotation' as const, quotationId: body.quotation_id }
            : body.kind === 'agreement' && typeof body.deal_id === 'string'
              ? { kind: 'agreement' as const, dealId: body.deal_id, title: String(body.title ?? ''), body: String(body.body ?? '') }
              : typeof body.request_id === 'string'
                ? { kind: 'resend' as const, requestId: body.request_id }
                : null
        if (!input) return NextResponse.json({ error: 'Unknown document.' }, { status: 400 })
        return NextResponse.json({ preview: await previewSignature(db, accountId, input) })
      } catch (err) {
        return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not load the preview.' }, { status: 400 })
      }
    }
    let created: { id: string } | { error: string }
    if (body.kind === 'quotation' && typeof body.quotation_id === 'string') {
      created = await createQuoteSignature(db, accountId, body.quotation_id, userId)
    } else if (body.kind === 'agreement' && typeof body.deal_id === 'string') {
      // The caller must be able to see the deal.
      const { data: deal } = await supabase.from('deals').select('id').eq('id', body.deal_id).maybeSingle()
      if (!deal) return NextResponse.json({ error: 'Deal not found.' }, { status: 404 })
      created = await createAgreementSignature(db, accountId, {
        dealId: body.deal_id,
        title: typeof body.title === 'string' ? body.title : '',
        body: typeof body.body === 'string' ? body.body : '',
        userId,
      })
    } else {
      return NextResponse.json({ error: 'Unknown document.' }, { status: 400 })
    }
    if ('error' in created) return NextResponse.json({ error: created.error }, { status: 400 })
    const reason = await sendSignatureRequest(db, created.id, userId)
    if (reason) return NextResponse.json({ error: reason, id: created.id }, { status: 400 })
    return NextResponse.json({ ok: true, id: created.id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
