// POST /api/documents/preview: what sending an invoice, quotation or
// payment reminder would send, for the "Check before sending" window.
// Sends nothing.
//
// Body: { kind: "invoice" | "quotation" | "reminder", id, conversationId?, emailOnly?, emailNow?, email? }

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { cleanEmail } from '@/lib/documents/deliver'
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
    // emailNow: the "Email now" button; email (optional) is a typed address.
    let emailNow: { to: string | null } | undefined
    if (body.emailNow === true) {
      const typed = typeof body.email === 'string' && body.email.trim() ? cleanEmail(body.email) : null
      if (typeof body.email === 'string' && body.email.trim() && !typed) {
        return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 })
      }
      emailNow = { to: typed }
    }
    const preview = await previewDocumentSend(supabaseAdmin(), accountId, kind, id, { conversationId, emailOnly: body.emailOnly === true, emailNow })
    return NextResponse.json({ preview })
  } catch (err) {
    if (err instanceof PreviewError) return NextResponse.json({ error: err.message }, { status: err.status })
    return toErrorResponse(err)
  }
}
