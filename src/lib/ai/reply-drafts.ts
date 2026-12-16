// AI replies held for approval (migration 111).
//
// With "Hold AI replies for my approval" on, the auto reply does not send
// its answer. It is kept here as a pending draft, the team gets a push
// alert, and a person sends it (as is or edited) or discards it from the
// chat. Only one draft per chat waits at a time: a newer answer replaces
// the older one.

import type { SupabaseClient } from '@supabase/supabase-js'
import { sendPushToAccount } from '@/lib/notifications/web-push'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

export interface ReplyDraft {
  id: string
  conversation_id: string
  contact_id: string | null
  text: string
  status: 'pending' | 'sent' | 'discarded' | 'replaced'
  created_at: string
  contact_name?: string | null
}

export const DRAFT_COLUMNS = 'id, conversation_id, contact_id, text, status, created_at'
export const DRAFT_TEXT_MAX = 4096

export class DraftError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

/** Keeps the AI's answer for a person to approve, and alerts the team. Never throws. */
export async function holdReplyForApproval(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; contactId: string | null; text: string },
): Promise<boolean> {
  try {
    const now = new Date().toISOString()
    await db
      .from('ai_reply_drafts')
      .update({ status: 'replaced', decided_at: now })
      .eq('conversation_id', args.conversationId)
      .eq('status', 'pending')
    const { error } = await db.from('ai_reply_drafts').insert({
      account_id: args.accountId,
      conversation_id: args.conversationId,
      contact_id: args.contactId,
      text: args.text.slice(0, DRAFT_TEXT_MAX),
    })
    if (error) {
      console.error('[ai drafts] could not keep the draft (has migration 111 been run?):', error.message)
      return false
    }
    let name = 'A customer'
    if (args.contactId) {
      const { data } = await db.from('contacts').select('name, phone').eq('id', args.contactId).maybeSingle()
      const c = data as { name?: string | null; phone?: string | null } | null
      name = c?.name || c?.phone || name
    }
    await sendPushToAccount(db, {
      accountId: args.accountId,
      payload: {
        title: 'AI reply waiting for your OK',
        body: `${name}: ${args.text.slice(0, 100)}`,
        url: `/inbox?c=${encodeURIComponent(args.conversationId)}`,
        conversationId: args.conversationId,
      },
    })
    return true
  } catch (err) {
    console.error('[ai drafts] hold failed:', err)
    return false
  }
}

/** Pending drafts for the account (newest first), or for one chat. */
export async function listPendingDrafts(
  db: SupabaseClient,
  accountId: string,
  conversationId?: string | null,
): Promise<ReplyDraft[]> {
  let q = db
    .from('ai_reply_drafts')
    .select(`${DRAFT_COLUMNS}, contact:contacts(name, phone)`)
    .eq('account_id', accountId)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(50)
  if (conversationId) q = q.eq('conversation_id', conversationId)
  const { data, error } = await q
  if (error) return []
  return (data ?? []).map((r) => {
    const row = r as unknown as ReplyDraft & { contact: { name: string | null; phone: string | null } | null }
    const { contact, ...rest } = row
    return { ...rest, contact_name: contact?.name || contact?.phone || null }
  })
}

/**
 * Sends a pending draft (with the person's edits) in its chat. The draft
 * is claimed first, so two people clicking Send never send it twice.
 */
export async function sendDraft(
  db: SupabaseClient,
  accountId: string,
  id: string,
  userId: string,
  text: string,
): Promise<{ messageId: string }> {
  const body = text.replace(/\r\n/g, '\n').trim()
  if (!body) throw new DraftError('The reply is empty.')
  if (body.length > DRAFT_TEXT_MAX) throw new DraftError('The reply is too long.')
  const now = new Date().toISOString()
  const { data: claimed } = await db
    .from('ai_reply_drafts')
    .update({ status: 'sent', sent_text: body, decided_by: userId, decided_at: now })
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('status', 'pending')
    .select(DRAFT_COLUMNS)
    .maybeSingle()
  const draft = claimed as ReplyDraft | null
  if (!draft) throw new DraftError('This reply was already sent, discarded or replaced.', 409)
  try {
    const sent = await sendMessageToConversation(db, accountId, {
      conversationId: draft.conversation_id,
      messageType: 'text',
      contentText: body,
      senderId: userId,
    })
    return { messageId: sent.messageId }
  } catch (err) {
    // Not sent: put it back so it can be tried again.
    await db.from('ai_reply_drafts').update({ status: 'pending', sent_text: null, decided_by: null, decided_at: null }).eq('id', id)
    const message = err instanceof Error ? err.message : 'Sending failed.'
    if (/24|window|re-engage|131047/i.test(message)) {
      throw new DraftError('The customer wrote more than 24 hours ago, so WhatsApp no longer allows a free reply. Send a template from the chat instead.')
    }
    throw new DraftError(message.slice(0, 300))
  }
}

/** Discards a pending draft. */
export async function discardDraft(db: SupabaseClient, accountId: string, id: string, userId: string): Promise<void> {
  await db
    .from('ai_reply_drafts')
    .update({ status: 'discarded', decided_by: userId, decided_at: new Date().toISOString() })
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('status', 'pending')
}
