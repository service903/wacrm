// ============================================================
// Catalog messages in a chat: agents sending items from the inbox, and
// customers browsing or tapping "Buy now" (webhook).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  ITEM_COLUMNS,
  MEDIA_MAX,
  NO_CATEGORY_ID,
  buildCatalogMenu,
  buildCategoryItems,
  buildItemCard,
  isInStock,
  matchesKeyword,
  parseCatalogReplyId,
  paymentItemFor,
  rowToItem,
  rowToSettings,
  type CatalogCategory,
  type CatalogItem,
} from '@/lib/catalog/catalog'
import { createPaymentRequest, loadPaymentSettings } from '@/lib/payments/create-request'
import { formatRupees } from '@/lib/payments/whatsapp-pay'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

/** At most this many items per "Send from catalog". */
export const SEND_MAX_ITEMS = 10

export async function loadCatalog(
  db: SupabaseClient,
  accountId: string,
): Promise<{ categories: CatalogCategory[]; items: CatalogItem[] }> {
  const [cats, items] = await Promise.all([
    db
      .from('catalog_categories')
      .select('id, name, position')
      .eq('account_id', accountId)
      .order('position')
      .order('name'),
    db
      .from('catalog_items')
      .select(ITEM_COLUMNS)
      .eq('account_id', accountId)
      .order('position')
      .order('created_at'),
  ])
  if (cats.error || items.error) {
    throw new Error('Could not load the catalog. Has migration 069 been run in Supabase?')
  }
  return {
    categories: (cats.data ?? []).map((c) => ({
      id: String(c.id),
      name: String(c.name),
      position: Number(c.position ?? 0),
    })),
    items: (items.data ?? []).map((r) => rowToItem(r as Record<string, unknown>)),
  }
}

async function loadItem(db: SupabaseClient, accountId: string, itemId: string): Promise<CatalogItem | null> {
  const { data } = await db
    .from('catalog_items')
    .select(ITEM_COLUMNS)
    .eq('account_id', accountId)
    .eq('id', itemId)
    .maybeSingle()
  return data ? rowToItem(data as Record<string, unknown>) : null
}

/**
 * Sends one item: its other photos and videos first when `withGallery`
 * is set, then the card (cover, price, buttons).
 */
async function sendItem(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  item: CatalogItem,
  opts: { canBuy: boolean; withGallery: boolean; senderId: string | null },
) {
  if (opts.withGallery) {
    for (const m of item.media.slice(1, MEDIA_MAX)) {
      await sendMessageToConversation(db, accountId, {
        conversationId,
        messageType: m.type,
        mediaUrl: m.url,
        senderId: opts.senderId,
      })
    }
  }
  await sendMessageToConversation(db, accountId, {
    conversationId,
    messageType: 'interactive',
    interactivePayload: buildItemCard(item, { canBuy: opts.canBuy }),
    senderId: opts.senderId,
  })
}

/** Inbox > + > Send from catalog. Returns how many items were sent. */
export async function sendCatalogItems(
  db: SupabaseClient,
  accountId: string,
  args: { conversationId: string; itemIds: string[]; withGallery: boolean; senderId: string | null },
): Promise<number> {
  const ids = Array.from(new Set(args.itemIds)).slice(0, SEND_MAX_ITEMS)
  if (ids.length === 0) return 0
  const { data, error } = await db
    .from('catalog_items')
    .select(ITEM_COLUMNS)
    .eq('account_id', accountId)
    .in('id', ids)
  if (error) throw new Error('Could not load the catalog. Has migration 069 been run in Supabase?')
  const byId = new Map((data ?? []).map((r) => [String(r.id), rowToItem(r as Record<string, unknown>)]))
  const canBuy = (await loadPaymentSettings(db, accountId)) !== null
  let sent = 0
  for (const id of ids) {
    const item = byId.get(id)
    if (!item) continue
    await sendItem(db, accountId, args.conversationId, item, {
      canBuy,
      withGallery: args.withGallery,
      senderId: args.senderId,
    })
    sent++
  }
  return sent
}

async function sendText(accountId: string, conversationId: string, text: string) {
  await sendMessageToConversation(supabaseAdmin(), accountId, {
    conversationId,
    messageType: 'text',
    contentText: text,
  })
}

/**
 * Called by the webhook for every customer message no bot menu took.
 * Handles taps on catalog messages ("Buy now", "Ask a question", list
 * rows) and the browse keyword. Returns true when it answered, so
 * keyword automations and the AI reply stay quiet. Never throws.
 */
export async function dispatchInboundToCatalog(args: {
  accountId: string
  conversationId: string
  replyId: string | null
  text: string
}): Promise<boolean> {
  const { accountId, conversationId } = args
  const reply = parseCatalogReplyId(args.replyId)
  if (!reply && !args.text.trim()) return false
  const db = supabaseAdmin()

  try {
    if (!reply) {
      // Only when a business turned customer browsing on.
      const { data: settingsRow, error } = await db
        .from('catalog_settings')
        .select('browse_enabled, keywords, intro')
        .eq('account_id', accountId)
        .maybeSingle()
      if (error || !settingsRow) return false
      const settings = rowToSettings(settingsRow)
      if (!settings.browseEnabled || !matchesKeyword(args.text, settings.keywords)) return false
      return await sendMenu(db, accountId, conversationId, settings.intro)
    }

    if (reply.action === 'menu') {
      const { data: settingsRow } = await db
        .from('catalog_settings')
        .select('browse_enabled, keywords, intro')
        .eq('account_id', accountId)
        .maybeSingle()
      return await sendMenu(db, accountId, conversationId, rowToSettings(settingsRow).intro)
    }

    if (reply.action === 'category') {
      const { categories, items } = await loadCatalog(db, accountId)
      const category =
        reply.categoryId === NO_CATEGORY_ID
          ? { id: NO_CATEGORY_ID, name: 'More' }
          : categories.find((c) => c.id === reply.categoryId)
      const list = category ? buildCategoryItems(category, items, categories) : null
      if (!list) {
        await sendText(accountId, conversationId, 'Sorry, nothing is available in this category right now.')
        return true
      }
      await sendMessageToConversation(db, accountId, {
        conversationId,
        messageType: 'interactive',
        interactivePayload: list,
      })
      return true
    }

    const item = await loadItem(db, accountId, reply.itemId)
    if (!item || !item.active) {
      await sendText(accountId, conversationId, 'Sorry, this item is no longer available. Our team will get back to you.')
      return true
    }

    if (reply.action === 'item') {
      const canBuy = (await loadPaymentSettings(db, accountId)) !== null
      await sendItem(db, accountId, conversationId, item, { canBuy, withGallery: true, senderId: null })
      return true
    }

    if (reply.action === 'ask') {
      await sendText(
        accountId,
        conversationId,
        `Sure! Please type your question about *${item.name}* and our team will reply soon.`,
      )
      return true
    }

    // Buy now.
    if (!isInStock(item)) {
      await sendText(
        accountId,
        conversationId,
        `Sorry, *${item.name}* is out of stock right now. Our team will let you know when it is back.`,
      )
      return true
    }
    const settings = await loadPaymentSettings(db, accountId)
    if (!settings) {
      await sendText(
        accountId,
        conversationId,
        `Thank you for choosing *${item.name}*! Our team will share the payment details shortly.`,
      )
      return true
    }
    const line = paymentItemFor(item)
    await createPaymentRequest(db, accountId, {
      conversationId,
      items: [line],
      note: `*${item.name}*\nTotal ${formatRupees(line.amount)}. Tap the button below to pay by UPI.`,
      settings,
    })
    return true
  } catch (err) {
    console.error('[catalog] inbound handling failed:', err instanceof Error ? err.message : err)
    // A tap on our own button was meant for us: say something rather
    // than leave the customer waiting.
    if (reply) {
      try {
        await sendText(accountId, conversationId, 'Thank you! Our team will get back to you shortly.')
      } catch {
        // nothing more we can do
      }
      return true
    }
    return false
  }
}

async function sendMenu(db: SupabaseClient, accountId: string, conversationId: string, intro: string) {
  const { categories, items } = await loadCatalog(db, accountId)
  const menu = buildCatalogMenu(categories, items, intro)
  if (!menu) return false
  await sendMessageToConversation(db, accountId, {
    conversationId,
    messageType: 'interactive',
    interactivePayload: menu,
  })
  return true
}
