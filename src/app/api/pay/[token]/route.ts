// ============================================================
// /api/pay/[token]  PUBLIC pay page API (migration 085). No login: the
// long random token in the link is the key.
//   GET   the invoice PDF (a short lived download link)
//   POST  { utr, paid_on, note? }  the customer says "I have paid".
//         Saved on the invoice and staff are alerted. The invoice stays
//         unpaid until a staff member checks the bank and marks it paid.
// ============================================================

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import { ensurePdf, INVOICE_COLUMNS, type InvoiceRow } from '@/lib/invoices/issue'
import { loadPayInvoice } from '@/lib/invoices/pay-page'
import { notifyPaidClaim, parsePaidClaim } from '@/lib/invoices/reminders'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { PRIVATE_FILES_BUCKET } from '@/lib/storage/private-files'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ token: string }> }

const NO_STORE = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }

export async function GET(request: Request, { params }: Ctx) {
  const limit = checkRateLimit(`pay-pdf:${getClientIp(request)}`, { limit: 30, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const db = supabaseAdmin()
  const found = await loadPayInvoice(db, token)
  if (!found) return NextResponse.json({ error: 'This link is not valid.' }, { status: 404, headers: NO_STORE })
  try {
    const { data } = await db.from('invoices').select(INVOICE_COLUMNS).eq('id', found.id).single()
    const inv = await ensurePdf(db, found.account_id, data as InvoiceRow)
    const name = `${inv.number.replace(/\//g, '-')}.pdf`
    const { data: signed, error } = await db.storage
      .from(PRIVATE_FILES_BUCKET)
      .createSignedUrl(inv.pdf_path!, 600, { download: name })
    if (error || !signed?.signedUrl) throw new Error(error?.message ?? 'no link')
    return NextResponse.redirect(signed.signedUrl, { headers: NO_STORE })
  } catch (err) {
    console.error('[pay] PDF failed:', err)
    return NextResponse.json({ error: 'The invoice PDF could not be opened. Please try again.' }, { status: 500, headers: NO_STORE })
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const limit = checkRateLimit(`pay-claim:${getClientIp(request)}`, { limit: 6, windowMs: 10 * 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  const db = supabaseAdmin()
  const inv = await loadPayInvoice(db, token)
  if (!inv) return NextResponse.json({ error: 'This link is not valid.' }, { status: 404, headers: NO_STORE })
  if (inv.status === 'paid') return NextResponse.json({ ok: true, alreadyPaid: true }, { headers: NO_STORE })
  if (inv.status !== 'unpaid') {
    return NextResponse.json({ error: 'This invoice was cancelled.' }, { status: 400, headers: NO_STORE })
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  // Hidden field people never fill in; bots do.
  if (typeof body?.company === 'string' && body.company.trim()) return NextResponse.json({ ok: true }, { headers: NO_STORE })
  const parsed = parsePaidClaim(body)
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400, headers: NO_STORE })

  const { error } = await db
    .from('invoices')
    // Once someone says they paid, the reminders stop.
    .update({ paid_claim: parsed.claim, reminders_paused: true, updated_at: new Date().toISOString() })
    .eq('id', inv.id)
    .eq('status', 'unpaid')
  if (error) {
    console.error('[pay] saving claim failed:', error)
    return NextResponse.json({ error: 'Could not send. Please try again.' }, { status: 500, headers: NO_STORE })
  }
  await notifyPaidClaim(db, inv, parsed.claim)
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
