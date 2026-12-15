// ============================================================
// /api/reviews/request - ask contacts for a Google review, with no
// invoice needed (contact page, chat, contacts list). agent+
//   POST { contactIds: string[] }  ->  { sent, queued, skipped[] }
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { askForReviews, MAX_ASK } from '@/lib/reviews/reviews'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await req.json().catch(() => ({}))) as { contactIds?: unknown }
    const ids = Array.isArray(body.contactIds) ? body.contactIds.filter((x): x is string => typeof x === 'string' && UUID.test(x)) : []
    if (ids.length === 0) return NextResponse.json({ error: 'Choose at least one contact.' }, { status: 400 })
    if (ids.length > MAX_ASK) return NextResponse.json({ error: `Choose at most ${MAX_ASK} contacts at a time.` }, { status: 400 })
    const result = await askForReviews(supabaseAdmin(), accountId, ids)
    if ('error' in result) return NextResponse.json(result, { status: 400 })
    return NextResponse.json(result)
  } catch (err) {
    return toErrorResponse(err)
  }
}
