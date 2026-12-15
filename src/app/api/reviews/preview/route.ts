// ============================================================
// /api/reviews/preview - the review message one customer would get,
// shown before "Ask for a review" sends anything. agent+
//   POST { contactId }  ->  { text, buttons, template, warning }
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { previewReviewMessage } from '@/lib/reviews/reviews'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await req.json().catch(() => ({}))) as { contactId?: unknown }
    if (typeof body.contactId !== 'string' || !UUID.test(body.contactId)) {
      return NextResponse.json({ error: 'Choose a contact.' }, { status: 400 })
    }
    const result = await previewReviewMessage(supabaseAdmin(), accountId, body.contactId)
    if ('error' in result) return NextResponse.json(result, { status: 400 })
    return NextResponse.json(result)
  } catch (err) {
    return toErrorResponse(err)
  }
}
