// POST /api/documents/preview: what sending an invoice, quotation or
// payment reminder would send, for the "Check before sending" window.
// Sends nothing.
//
// Body: { kind: "invoice" | "quotation" | "reminder", id, conversationId?, emailOnly? }

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { PreviewError, previewDocumentSend, type PreviewKind } from '@/lib/documents/preview'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const KINDS: PreviewKind[] = ['invoice', 'quotation', 'reminder']

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const kind = body.kind as PreviewKind
    const id = typeof body.id === 'string' ? body.id : ''
    if (!KINDS.includes(kind) || !UUID_RE.test(id)) {
      return NextResponse.json({ error: 'Choose a document.' }, { status: 400 })
    }
    const conversationId =
      typeof body.conversationId === 'string' && UUID_RE.test(body.conversationId) ? body.conversationId : null
    const preview = await previewDocumentSend(supabaseAdmin(), accountId, kind, id, { conversationId, emailOnly: body.emailOnly === true })
    return NextResponse.json({ preview })
  } catch (err) {
    if (err instanceof PreviewError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
