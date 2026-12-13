// ============================================================
// Filing documents a customer sends in the chat (migration 100).
//
// When a customer sends a photo or PDF and one of their deals has a
// document checklist that was requested and is still missing items,
// the CRM replies "Which document is this?" with the missing items as
// a WhatsApp list. A tap files the file under that item, ticks it off
// and says what is still needed. Server only.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import type { InteractiveListPayload, InteractiveListRow } from '@/lib/whatsapp/interactive'
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { joinLabels, loadChecklistSettings, pendingItems, refreshCompletion } from './checklists'
import { DOC_REPLY_PREFIX } from './reply-prefix'

/** Row id for "Something else": the file is not on any list. */
export const OTHER_ITEM = 'x'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface PendingDoc {
  itemId: string
  label: string
  listName: string
}

export function docReplyId(messageId: string, itemId: string): string {
  return `${DOC_REPLY_PREFIX}${messageId}:${itemId}`
}

export function parseDocReplyId(id: string | null | undefined): { messageId: string; itemId: string | null } | null {
  if (!id?.startsWith(DOC_REPLY_PREFIX)) return null
  const [messageId, itemId] = id.slice(DOC_REPLY_PREFIX.length).split(':')
  if (!messageId || !UUID_RE.test(messageId)) return null
  if (itemId === OTHER_ITEM) return { messageId, itemId: null }
  if (!itemId || !UUID_RE.test(itemId)) return null
  return { messageId, itemId }
}

function cut(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
}

/** The "Which document is this?" list: up to 9 missing documents and "Something else". */
export function buildDocumentPicker(messageId: string, pending: PendingDoc[]): InteractiveListPayload | null {
  if (pending.length === 0) return null
  const max = INTERACTIVE_LIMITS.maxListRowsTotal - 1
  const rows: InteractiveListRow[] = pending.slice(0, max).map((p) => {
    const title = cut(p.label, INTERACTIVE_LIMITS.listRowTitleMaxLength)
    // A long label shows in full underneath; a short one shows its list.
    const description = cut(title === p.label ? p.listName : p.label, INTERACTIVE_LIMITS.listRowDescriptionMaxLength)
    return { id: docReplyId(messageId, p.itemId), title, ...(description ? { description } : {}) }
  })
  rows.push({ id: docReplyId(messageId, OTHER_ITEM), title: 'Something else' })
  return {
    kind: 'list',
    body: 'Thank you, we got your file. Which document is this? Tap below to choose, so we can file it.',
    button_label: 'Choose document',
    sections: [{ rows }],
  }
}

/** Required documents still to come on this contact's requested, open lists. */
export async function pendingDocsForContact(db: SupabaseClient, accountId: string, contactId: string): Promise<PendingDoc[]> {
  const { data: deals } = await db.from('deals').select('id').eq('account_id', accountId).eq('contact_id', contactId)
  const dealIds = ((deals ?? []) as { id: string }[]).map((d) => d.id)
  if (!dealIds.length) return []
  const { data: lists } = await db
    .from('deal_checklists')
    .select('id, name')
    .eq('account_id', accountId)
    .in('deal_id', dealIds)
    .is('completed_at', null)
    .not('requested_at', 'is', null)
    .order('created_at')
  const open = (lists ?? []) as { id: string; name: string }[]
  if (!open.length) return []
  const { data: items } = await db
    .from('deal_checklist_items')
    .select('id, checklist_id, label, required, status, position')
    .in('checklist_id', open.map((l) => l.id))
    .order('position')
  const rows = (items ?? []) as { id: string; checklist_id: string; label: string; required: boolean; status: 'missing' | 'received' | 'rejected' }[]
  const out: PendingDoc[] = []
  for (const l of open) {
    for (const it of pendingItems(rows.filter((r) => r.checklist_id === l.id))) {
      out.push({ itemId: it.id, label: it.label, listName: l.name })
    }
  }
  return out
}

/**
 * A photo or PDF from the customer. Asks which document it is when they
 * have documents to send. Returns true when it asked. Never throws.
 */
export async function dispatchInboundToDocuments(args: {
  accountId: string
  conversationId: string
  contactId: string
  messageId: string
}): Promise<boolean> {
  try {
    const db = supabaseAdmin()
    const settings = await loadChecklistSettings(db, args.accountId)
    if (!settings.ask_on_file) return false
    const pending = await pendingDocsForContact(db, args.accountId, args.contactId)
    const picker = buildDocumentPicker(args.messageId, pending)
    if (!picker) return false
    await sendMessageToConversation(db, args.accountId, {
      conversationId: args.conversationId,
      messageType: 'interactive',
      interactivePayload: picker,
      replyToMessageId: args.messageId,
    })
    return true
  } catch (err) {
    console.error('[documents] could not ask which document:', err instanceof Error ? err.message : err)
    return false
  }
}

async function say(accountId: string, conversationId: string, text: string): Promise<void> {
  await sendMessageToConversation(supabaseAdmin(), accountId, { conversationId, messageType: 'text', contentText: text })
}

/** What the customer is told after filing. */
export function filedText(label: string, stillNeeded: string[]): string {
  if (stillNeeded.length === 0) return `Thank you! We have saved your ${label}. That is everything we need for now.`
  return `Thank you! We have saved your ${label}.\n\nStill needed: ${joinLabels(stillNeeded)}.`
}

/**
 * A tap on the "Which document is this?" list. Files the message's file
 * under the chosen item. Returns true when it answered. Never throws.
 */
export async function dispatchDocumentTap(args: {
  accountId: string
  conversationId: string
  replyId: string | null
}): Promise<boolean> {
  const reply = parseDocReplyId(args.replyId)
  if (!reply) return false
  const { accountId, conversationId } = args
  const db = supabaseAdmin()
  try {
    if (!reply.itemId) {
      await say(accountId, conversationId, 'No problem, our team will look at it.')
      return true
    }
    const { data: conv } = await db
      .from('conversations')
      .select('contact_id')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    const contactId = (conv as { contact_id: string } | null)?.contact_id
    const { data: msg } = await db
      .from('messages')
      .select('id, media_url, content_type, content_text, sender_type')
      .eq('id', reply.messageId)
      .eq('conversation_id', conversationId)
      .maybeSingle()
    const m = msg as { media_url: string | null; content_type: string; content_text: string | null; sender_type: string } | null
    const { data: itemRow } = await db
      .from('deal_checklist_items')
      .select('id, label, status, checklist_id, checklist:deal_checklists(account_id, deal:deals(contact_id))')
      .eq('id', reply.itemId)
      .eq('account_id', accountId)
      .maybeSingle()
    const item = itemRow as {
      id: string
      label: string
      status: string
      checklist_id: string
      checklist: { account_id: string; deal: { contact_id: string | null } | null } | null
    } | null
    // Only this customer's own file, for their own deal.
    if (!contactId || !m?.media_url || m.sender_type !== 'customer' || !item || item.checklist?.deal?.contact_id !== contactId) {
      await say(accountId, conversationId, 'Thank you! Our team will file it for you.')
      return true
    }
    if (item.status === 'received') {
      await say(accountId, conversationId, `We already have your ${item.label}. Our team will check this one too.`)
      return true
    }
    const now = new Date().toISOString()
    const name = `${item.label}${m.content_type === 'document' && m.content_text ? ` - ${m.content_text}` : ''}`.slice(0, 200)
    const { error } = await db
      .from('deal_checklist_items')
      .update({ status: 'received', file_url: m.media_url.slice(0, 1000), file_name: name, received_via: 'chat', received_at: now, note: null, updated_at: now })
      .eq('id', item.id)
    if (error) throw new Error(error.message)
    await refreshCompletion(db, item.checklist_id)
    const still = await pendingDocsForContact(db, accountId, contactId)
    await say(accountId, conversationId, filedText(item.label, still.map((p) => p.label)))
    return true
  } catch (err) {
    console.error('[documents] filing from the chat failed:', err instanceof Error ? err.message : err)
    try {
      await say(accountId, conversationId, 'Thank you! Our team will file it for you.')
    } catch {
      // nothing more we can do
    }
    return true
  }
}
