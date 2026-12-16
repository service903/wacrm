// GET /api/ai/reply-drafts[?conversation_id=]: AI replies waiting for
// approval (migration 111), for the whole account or one chat.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { listPendingDrafts } from '@/lib/ai/reply-drafts'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const c = new URL(request.url).searchParams.get('conversation_id')
    const conversationId = c && UUID_RE.test(c) ? c : null
    const db = supabaseAdmin()
    const drafts = await listPendingDrafts(db, accountId, conversationId)
    // active: approval is switched on, so the alerts check often.
    const { data } = await db.from('ai_configs').select('approve_replies').eq('account_id', accountId).limit(1).maybeSingle()
    return NextResponse.json({ drafts, active: (data as { approve_replies?: boolean } | null)?.approve_replies === true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
