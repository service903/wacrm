// ============================================================
// POST /api/calls/permission { conversationId } - ask the customer for
// permission to call them on WhatsApp (agent+). Their answer comes
// back as a chat message.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { SendMessageError, sendMessageToConversation } from '@/lib/whatsapp/send-message'

const DEFAULT_TEXT = 'We would like to call you on WhatsApp. Please tap the button to allow calls from us.'

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as { conversationId?: unknown; text?: unknown }
    if (typeof body.conversationId !== 'string') {
      return NextResponse.json({ error: 'Open a chat first.' }, { status: 400 })
    }
    const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim().slice(0, 1000) : DEFAULT_TEXT
    try {
      await sendMessageToConversation(supabase, accountId, {
        conversationId: body.conversationId,
        messageType: 'interactive',
        contentText: text,
        interactivePayload: { kind: 'call_permission', body: text },
        senderId: userId,
      })
    } catch (err) {
      if (err instanceof SendMessageError) {
        return NextResponse.json({ error: err.message }, { status: err.status })
      }
      throw err
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
