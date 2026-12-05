// ============================================================
// /api/catalog/send - Inbox > + > Send from catalog (agent+).
//
//   POST { conversationId, itemIds: [...], withGallery?: boolean }
//   Each item goes out as its own message: cover photo or video,
//   price and details, "Buy now" and "Ask a question" buttons. With
//   withGallery, the item's other photos and videos go first.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isUuid } from '@/lib/catalog/catalog'
import { SEND_MAX_ITEMS, sendCatalogItems } from '@/lib/catalog/send'
import { SendMessageError } from '@/lib/whatsapp/send-message'

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (!isUuid(body.conversationId)) return NextResponse.json({ error: 'Open a chat first.' }, { status: 400 })
    const itemIds = Array.isArray(body.itemIds) ? body.itemIds.filter(isUuid) : []
    if (itemIds.length === 0) return NextResponse.json({ error: 'Choose at least one item.' }, { status: 400 })
    if (itemIds.length > SEND_MAX_ITEMS) {
      return NextResponse.json({ error: `Send up to ${SEND_MAX_ITEMS} items at a time.` }, { status: 400 })
    }
    try {
      const sent = await sendCatalogItems(supabase, accountId, {
        conversationId: body.conversationId,
        itemIds,
        withGallery: body.withGallery === true,
        senderId: userId,
      })
      return NextResponse.json({ sent })
    } catch (err) {
      if (err instanceof SendMessageError) {
        return NextResponse.json({ error: err.message }, { status: err.status })
      }
      throw err
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
