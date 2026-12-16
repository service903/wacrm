// PATCH /api/ai/reply-drafts/[id]
//   { action: "send", text }: sends the AI reply (as is or edited) (agent+)
//   { action: "discard" }:    drops it

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { discardDraft, DraftError, sendDraft } from '@/lib/ai/reply-drafts'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const db = supabaseAdmin()
    if (body.action === 'send') {
      const sent = await sendDraft(db, accountId, id, userId, typeof body.text === 'string' ? body.text : '')
      return NextResponse.json({ ok: true, ...sent })
    }
    if (body.action === 'discard') {
      await discardDraft(db, accountId, id, userId)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
  } catch (err) {
    if (err instanceof DraftError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
