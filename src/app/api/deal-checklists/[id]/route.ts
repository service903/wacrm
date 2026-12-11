// ============================================================
// /api/deal-checklists/[id] - one checklist on a deal (migration 087)
//   PATCH { action, ... }
//     request                     WhatsApp the customer what is missing
//     pause_reminders | resume_reminders
//     received  { item_id }       ticked off by hand (no file)
//     missing   { item_id }       back to missing, file removed
//     reject    { item_id, note } ask for it again ("photo is blurred")
//     add_item  { label, required? }
//     remove_item { item_id }
//     from_message { item_id, message_id }  a file the customer sent
//                                 in the chat
//   DELETE  remove the list from the deal
// Any team member who can see the deal.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { cleanLabel, MAX_ITEMS, refreshCompletion, requestDocuments } from '@/lib/documents/checklists'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

async function loadList(id: string) {
  const { supabase, accountId } = await getCurrentAccount()
  const db = supabaseAdmin()
  const { data } = await db.from('deal_checklists').select('id, account_id, deal_id').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) return null
  // The caller must be able to see the deal.
  const { data: deal } = await supabase.from('deals').select('id, contact_id').eq('id', (data as { deal_id: string }).deal_id).maybeSingle()
  if (!deal) return null
  return { db, accountId, list: data as { id: string; account_id: string; deal_id: string }, contactId: (deal as { contact_id: string | null }).contact_id }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { id } = await params
    const ctx = await loadList(id)
    if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { db, accountId, list, contactId } = ctx
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const now = new Date().toISOString()
    const itemId = typeof body.item_id === 'string' ? body.item_id : ''
    const item = itemId
      ? ((await db.from('deal_checklist_items').select('id, label').eq('id', itemId).eq('checklist_id', list.id).maybeSingle()).data as { id: string; label: string } | null)
      : null

    switch (body.action) {
      case 'request': {
        const reason = await requestDocuments(db, list.id, { reminder: false })
        if (reason) return NextResponse.json({ error: reason }, { status: 400 })
        await db
          .from('deal_checklists')
          .update({ requested_at: now, last_reminder_at: now, reminders_sent: 0, reminders_paused: false, reminder_error: null, updated_at: now })
          .eq('id', list.id)
        return NextResponse.json({ ok: true })
      }
      case 'pause_reminders':
      case 'resume_reminders': {
        await db.from('deal_checklists').update({ reminders_paused: body.action === 'pause_reminders', updated_at: now }).eq('id', list.id)
        return NextResponse.json({ ok: true })
      }
      case 'received':
      case 'missing':
      case 'reject': {
        if (!item) return NextResponse.json({ error: 'Not found' }, { status: 404 })
        const patch =
          body.action === 'received'
            ? { status: 'received', received_via: 'manual', received_at: now, note: null }
            : body.action === 'missing'
              ? { status: 'missing', file_url: null, file_name: null, received_via: null, received_at: null, note: null }
              : { status: 'rejected', note: typeof body.note === 'string' ? body.note.trim().slice(0, 200) || null : null }
        await db.from('deal_checklist_items').update({ ...patch, updated_at: now }).eq('id', item.id)
        await refreshCompletion(db, list.id)
        return NextResponse.json({ ok: true })
      }
      case 'add_item': {
        const label = cleanLabel(body.label)
        if (!label) return NextResponse.json({ error: 'Name the document.' }, { status: 400 })
        const { data: items } = await db.from('deal_checklist_items').select('position').eq('checklist_id', list.id)
        if ((items ?? []).length >= MAX_ITEMS) return NextResponse.json({ error: `Up to ${MAX_ITEMS} documents.` }, { status: 400 })
        const position = Math.max(-1, ...((items ?? []) as { position: number }[]).map((i) => i.position)) + 1
        await db.from('deal_checklist_items').insert({ account_id: accountId, checklist_id: list.id, label, required: body.required !== false, position })
        await refreshCompletion(db, list.id)
        return NextResponse.json({ ok: true })
      }
      case 'remove_item': {
        if (!item) return NextResponse.json({ error: 'Not found' }, { status: 404 })
        await db.from('deal_checklist_items').delete().eq('id', item.id)
        await refreshCompletion(db, list.id)
        return NextResponse.json({ ok: true })
      }
      case 'from_message': {
        if (!item) return NextResponse.json({ error: 'Not found' }, { status: 404 })
        const messageId = typeof body.message_id === 'string' ? body.message_id : ''
        const { data: msg } = await db
          .from('messages')
          .select('id, media_url, content_type, content_text, sender_type, conversation:conversations(account_id, contact_id)')
          .eq('id', messageId)
          .maybeSingle()
        const m = msg as {
          media_url: string | null
          content_type: string
          content_text: string | null
          sender_type: string
          conversation: { account_id: string; contact_id: string } | null
        } | null
        if (!m || m.conversation?.account_id !== accountId || !m.media_url) {
          return NextResponse.json({ error: 'That message has no file.' }, { status: 400 })
        }
        if (contactId && m.conversation.contact_id !== contactId) {
          return NextResponse.json({ error: 'That file is from a different contact than the deal.' }, { status: 400 })
        }
        const name = `${item.label}${m.content_type === 'document' && m.content_text ? ` - ${m.content_text}` : ''}`.slice(0, 200)
        await db
          .from('deal_checklist_items')
          .update({ status: 'received', file_url: m.media_url.slice(0, 1000), file_name: name, received_via: 'chat', received_at: now, note: null, updated_at: now })
          .eq('id', item.id)
        await refreshCompletion(db, list.id)
        return NextResponse.json({ ok: true })
      }
      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, { params }: Ctx) {
  try {
    const { id } = await params
    const ctx = await loadList(id)
    if (!ctx) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    await ctx.db.from('deal_checklists').delete().eq('id', ctx.list.id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
