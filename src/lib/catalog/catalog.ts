// ============================================================
// Catalog (migration 069): products and services the business sells.
//
// Pure helpers shared by the API routes, the inbox, the Catalog page
// and the webhook:
//   - parse and check what the Catalog page sends,
//   - GST maths (prices are whole paise, Rs 1 = 100),
//   - the WhatsApp messages: an item card (photo or video, price,
//     "Buy now" / "Ask a question") and the browse menus (lists).
// ============================================================

import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import { CATALOG_REPLY_PREFIX } from '@/lib/catalog/reply-prefix'
import type {
  InteractiveButtonsPayload,
  InteractiveListPayload,
  InteractiveListRow,
} from '@/lib/whatsapp/interactive'
import { ITEM_NAME_MAX, MAX_AMOUNT_PAISE, formatRupees, rupeesToPaise } from '@/lib/payments/whatsapp-pay'

export const ITEM_KINDS = ['product', 'service'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

export const CATALOG_NAME_MAX = ITEM_NAME_MAX // 60, a WhatsApp payment item name
export const CATEGORY_NAME_MAX = INTERACTIVE_LIMITS.listRowTitleMaxLength // 24
export const DESCRIPTION_MAX = 800
export const SKU_MAX = 40
export const UNIT_MAX = 20
export const MEDIA_MAX = 10
export const KEYWORDS_MAX = 5
export const KEYWORD_MAX = 30
export const INTRO_MAX = 500

/** GST slabs offered on the Catalog page (GST 2.0 plus the older ones). */
export const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28, 40] as const

/** Suggested units; any short text is allowed. */
export const UNIT_SUGGESTIONS = ['piece', 'kg', 'g', 'litre', 'metre', 'box', 'pack', 'hour', 'day', 'month', 'year', 'session'] as const

export type CatalogMediaType = 'image' | 'video'

export interface CatalogMedia {
  type: CatalogMediaType
  /** Public link Meta fetches when the item is sent. */
  url: string
  /** Storage object path in the chat-media bucket, for clean up. */
  path: string
}

export interface CatalogItem {
  id: string
  categoryId: string | null
  kind: ItemKind
  name: string
  description: string
  sku: string | null
  /** Paise. */
  price: number
  /** Paise, or null. */
  mrp: number | null
  unit: string | null
  priceIncludesGst: boolean
  gstRate: number
  hsnSac: string | null
  stock: number | null
  active: boolean
  media: CatalogMedia[]
  position: number
  createdAt?: string
  updatedAt?: string
}

export interface CatalogCategory {
  id: string
  name: string
  position: number
}

export interface CatalogSettings {
  browseEnabled: boolean
  keywords: string[]
  intro: string
}

export const DEFAULT_CATALOG_SETTINGS: CatalogSettings = {
  browseEnabled: false,
  keywords: ['catalog'],
  intro: '',
}

export const ITEM_COLUMNS =
  'id, category_id, kind, name, description, sku, price, mrp, unit, price_includes_gst, gst_rate, hsn_sac, stock, active, media, position, created_at, updated_at'

export function rowToItem(r: Record<string, unknown>): CatalogItem {
  return {
    id: String(r.id),
    categoryId: (r.category_id as string | null) ?? null,
    kind: r.kind === 'service' ? 'service' : 'product',
    name: String(r.name ?? ''),
    description: String(r.description ?? ''),
    sku: (r.sku as string | null) ?? null,
    price: Number(r.price),
    mrp: r.mrp === null || r.mrp === undefined ? null : Number(r.mrp),
    unit: (r.unit as string | null) ?? null,
    priceIncludesGst: r.price_includes_gst !== false,
    gstRate: Number(r.gst_rate ?? 0),
    hsnSac: (r.hsn_sac as string | null) ?? null,
    stock: r.stock === null || r.stock === undefined ? null : Number(r.stock),
    active: r.active !== false,
    media: Array.isArray(r.media) ? (r.media as CatalogMedia[]) : [],
    position: Number(r.position ?? 0),
    createdAt: r.created_at as string | undefined,
    updatedAt: r.updated_at as string | undefined,
  }
}

export function rowToSettings(r: Record<string, unknown> | null | undefined): CatalogSettings {
  if (!r) return { ...DEFAULT_CATALOG_SETTINGS }
  return {
    browseEnabled: r.browse_enabled === true,
    keywords: Array.isArray(r.keywords) && r.keywords.length ? (r.keywords as string[]) : ['catalog'],
    intro: String(r.intro ?? ''),
  }
}

// ------------------------------------------------------------
// Input checks
// ------------------------------------------------------------

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

/** The database columns an item write sets. */
export interface ItemRow {
  category_id: string | null
  kind: ItemKind
  name: string
  description: string
  sku: string | null
  price: number
  mrp: number | null
  unit: string | null
  price_includes_gst: boolean
  gst_rate: number
  hsn_sac: string | null
  stock: number | null
  active: boolean
  media: CatalogMedia[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v)
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
}

function money(v: unknown): number | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  return rupeesToPaise(v)
}

/**
 * Media must be this account's own upload in the public chat-media
 * bucket, so a crafted request can't make the CRM send someone else's
 * file under the business's name.
 */
export function parseMedia(raw: unknown, accountId: string): Parsed<CatalogMedia[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'Invalid photos and videos.' }
  if (raw.length > MEDIA_MAX) return { ok: false, error: `Up to ${MEDIA_MAX} photos and videos per item.` }
  const prefix = `account-${accountId}/catalog/`
  const out: CatalogMedia[] = []
  for (const m of raw) {
    const r = (m ?? {}) as Record<string, unknown>
    const type = r.type === 'video' ? 'video' : r.type === 'image' ? 'image' : null
    const url = typeof r.url === 'string' ? r.url : ''
    const path = typeof r.path === 'string' ? r.path : ''
    if (!type || !path.startsWith(prefix) || path.includes('..')) {
      return { ok: false, error: 'Invalid photo or video.' }
    }
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      return { ok: false, error: 'Invalid photo or video link.' }
    }
    if (parsed.protocol !== 'https:' || !parsed.pathname.endsWith(`/storage/v1/object/public/chat-media/${path}`)) {
      return { ok: false, error: 'Invalid photo or video link.' }
    }
    out.push({ type, url, path })
  }
  return { ok: true, value: out }
}

/** Checks a create or update from the Catalog page. */
export function parseItemInput(body: Record<string, unknown>, accountId: string): Parsed<ItemRow> {
  const name = text(body.name)
  if (!name) return { ok: false, error: 'Give the item a name.' }
  if (name.length > CATALOG_NAME_MAX) return { ok: false, error: `Names are limited to ${CATALOG_NAME_MAX} characters.` }

  const description = text(body.description)
  if (description.length > DESCRIPTION_MAX) {
    return { ok: false, error: `The description is limited to ${DESCRIPTION_MAX} characters.` }
  }

  const price = money(body.price)
  if (price === null) return { ok: false, error: 'Enter a valid price.' }
  if (price > MAX_AMOUNT_PAISE) return { ok: false, error: 'The price can be at most ₹5,00,000 (the UPI limit).' }

  let mrp: number | null = null
  if (text(body.mrp)) {
    mrp = money(body.mrp)
    if (mrp === null || mrp > MAX_AMOUNT_PAISE) return { ok: false, error: 'Enter a valid MRP, or leave it empty.' }
  }

  const gstRate = Number(body.gstRate ?? 0)
  if (!(GST_RATES as readonly number[]).includes(gstRate)) return { ok: false, error: 'Choose a GST rate.' }

  const hsnSac = text(body.hsnSac) || null
  if (hsnSac && !/^\d{4,8}$/.test(hsnSac)) {
    return { ok: false, error: 'The HSN or SAC code must be 4 to 8 digits.' }
  }

  const sku = text(body.sku) || null
  if (sku && sku.length > SKU_MAX) return { ok: false, error: `The SKU is limited to ${SKU_MAX} characters.` }

  const unit = text(body.unit) || null
  if (unit && unit.length > UNIT_MAX) return { ok: false, error: `The unit is limited to ${UNIT_MAX} characters.` }

  let stock: number | null = null
  if (text(body.stock)) {
    stock = Number(text(body.stock))
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000_000) {
      return { ok: false, error: 'Stock must be a whole number, or empty to not track it.' }
    }
  }

  const categoryId = body.categoryId === null || body.categoryId === '' || body.categoryId === undefined
    ? null
    : isUuid(body.categoryId) ? body.categoryId : undefined
  if (categoryId === undefined) return { ok: false, error: 'Invalid category.' }

  const media = parseMedia(body.media, accountId)
  if (!media.ok) return media

  return {
    ok: true,
    value: {
      category_id: categoryId,
      kind: body.kind === 'service' ? 'service' : 'product',
      name,
      description,
      sku,
      price,
      mrp,
      unit,
      price_includes_gst: body.priceIncludesGst !== false,
      gst_rate: gstRate,
      hsn_sac: hsnSac,
      stock,
      active: body.active !== false,
      media: media.value,
    },
  }
}

export function parseCategoryName(v: unknown): Parsed<string> {
  const name = text(v).replace(/\s+/g, ' ')
  if (!name) return { ok: false, error: 'Give the category a name.' }
  if (name.length > CATEGORY_NAME_MAX) {
    return { ok: false, error: `Category names are limited to ${CATEGORY_NAME_MAX} characters (a WhatsApp limit).` }
  }
  return { ok: true, value: name }
}

export function parseSettingsInput(body: Record<string, unknown>): Parsed<CatalogSettings> {
  const rawKeywords = Array.isArray(body.keywords) ? body.keywords : []
  const keywords = Array.from(
    new Set(rawKeywords.map((k) => normalizeKeyword(text(k))).filter(Boolean)),
  )
  if (keywords.length === 0) return { ok: false, error: 'Add at least one keyword, for example "catalog".' }
  if (keywords.length > KEYWORDS_MAX) return { ok: false, error: `Up to ${KEYWORDS_MAX} keywords.` }
  if (keywords.some((k) => k.length > KEYWORD_MAX)) {
    return { ok: false, error: `Keywords are limited to ${KEYWORD_MAX} characters.` }
  }
  const intro = text(body.intro)
  if (intro.length > INTRO_MAX) return { ok: false, error: `The welcome text is limited to ${INTRO_MAX} characters.` }
  return { ok: true, value: { browseEnabled: body.browseEnabled === true, keywords, intro } }
}

export function normalizeKeyword(v: string): string {
  return v.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()
}

/** "Catalog", "catalog!", " CATALOG " all match the keyword "catalog". */
export function matchesKeyword(message: string, keywords: string[]): boolean {
  const said = normalizeKeyword(message)
  if (!said) return false
  return keywords.some((k) => normalizeKeyword(k) === said)
}

// ------------------------------------------------------------
// GST
// ------------------------------------------------------------

export interface GstBreakup {
  /** Value before GST, paise. */
  taxable: number
  /** GST, paise. */
  gst: number
  /** What the customer pays, paise. */
  total: number
}

/** For one unit. Rounded to the paisa. */
export function gstBreakup(price: number, rate: number, includesGst: boolean): GstBreakup {
  if (!rate) return { taxable: price, gst: 0, total: price }
  if (includesGst) {
    const taxable = Math.round((price * 100) / (100 + rate))
    return { taxable, gst: price - taxable, total: price }
  }
  const gst = Math.round((price * rate) / 100)
  return { taxable: price, gst, total: price + gst }
}

/** What one unit costs the customer, GST included. */
export function customerPrice(item: Pick<CatalogItem, 'price' | 'gstRate' | 'priceIncludesGst'>): number {
  return gstBreakup(item.price, item.gstRate, item.priceIncludesGst).total
}

/** Whole percent off MRP, or null when there is no saving. */
export function discountPercent(item: Pick<CatalogItem, 'price' | 'mrp'>): number | null {
  if (!item.mrp || item.mrp <= item.price) return null
  const pct = Math.round(((item.mrp - item.price) * 100) / item.mrp)
  return pct > 0 ? pct : null
}

export function formatGstRate(rate: number): string {
  return `${Number.isInteger(rate) ? rate : rate.toFixed(2).replace(/0+$/, '')}%`
}

/** "₹1,180" or "₹1,000 + 18% GST", with "/ month" when there is a unit. */
export function priceLabel(item: Pick<CatalogItem, 'price' | 'gstRate' | 'priceIncludesGst' | 'unit'>): string {
  const base = formatRupees(item.price)
  const per = item.unit ? ` / ${item.unit}` : ''
  if (item.gstRate && !item.priceIncludesGst) return `${base}${per} + ${formatGstRate(item.gstRate)} GST`
  return `${base}${per}`
}

export function isInStock(item: Pick<CatalogItem, 'stock' | 'kind'>): boolean {
  return item.kind === 'service' || item.stock === null || item.stock > 0
}

// ------------------------------------------------------------
// WhatsApp messages
// ------------------------------------------------------------

/**
 * Reply ids on catalog messages. Prefixed so the webhook can tell them
 * from bot menus and automations, which never use "cat:".
 */
export { CATALOG_REPLY_PREFIX }

export type CatalogReply =
  | { action: 'buy'; itemId: string }
  | { action: 'ask'; itemId: string }
  | { action: 'item'; itemId: string }
  | { action: 'category'; categoryId: string }
  | { action: 'menu' }

export const catalogReplyId = {
  buy: (itemId: string) => `cat:buy:${itemId}`,
  ask: (itemId: string) => `cat:ask:${itemId}`,
  item: (itemId: string) => `cat:item:${itemId}`,
  category: (categoryId: string) => `cat:cat:${categoryId}`,
  menu: () => 'cat:menu',
}

export function parseCatalogReplyId(id: string | null | undefined): CatalogReply | null {
  if (!id || !id.startsWith(CATALOG_REPLY_PREFIX)) return null
  if (id === 'cat:menu') return { action: 'menu' }
  const m = /^cat:(buy|ask|item|cat):([0-9a-f-]{36})$/i.exec(id)
  if (!m || !isUuid(m[2])) return null
  if (m[1] === 'cat') return { action: 'category', categoryId: m[2] }
  return { action: m[1] as 'buy' | 'ask' | 'item', itemId: m[2] }
}

function cut(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s
}

/** The text under the photo: name, price, saving, description. */
export function itemCardBody(item: CatalogItem): string {
  const lines = [`*${item.name}*`]
  const pct = discountPercent(item)
  lines.push(pct && item.mrp ? `${priceLabel(item)}  ~${formatRupees(item.mrp)}~  (${pct}% off)` : priceLabel(item))
  if (!isInStock(item)) lines.push('_Out of stock_')
  if (item.description) lines.push('', item.description)
  return cut(lines.join('\n'), INTERACTIVE_LIMITS.bodyMaxLength)
}

export function itemCardFooter(item: CatalogItem): string | undefined {
  if (!item.gstRate) return undefined
  return item.priceIncludesGst ? 'Price includes GST' : `${formatGstRate(item.gstRate)} GST added at checkout`
}

/**
 * One item as a WhatsApp message: cover photo or video on top, the
 * details, and buttons. "Buy now" only when payments are set up and
 * the item is in stock.
 */
export function buildItemCard(item: CatalogItem, opts: { canBuy: boolean }): InteractiveButtonsPayload {
  const cover = item.media[0]
  const buttons = []
  if (opts.canBuy && isInStock(item)) buttons.push({ id: catalogReplyId.buy(item.id), title: 'Buy now' })
  buttons.push({ id: catalogReplyId.ask(item.id), title: 'Ask a question' })
  const payload: InteractiveButtonsPayload = {
    kind: 'buttons',
    body: itemCardBody(item),
    buttons,
  }
  if (cover) payload.header_media = { type: cover.type, link: cover.url }
  const footer = itemCardFooter(item)
  if (footer) payload.footer = footer
  return payload
}

function itemRow(item: CatalogItem): InteractiveListRow {
  const price = formatRupees(customerPrice(item))
  const rest = item.description.replace(/\s+/g, ' ').trim()
  return {
    id: catalogReplyId.item(item.id),
    title: cut(item.name, INTERACTIVE_LIMITS.listRowTitleMaxLength),
    description: cut(rest ? `${price} · ${rest}` : price, INTERACTIVE_LIMITS.listRowDescriptionMaxLength),
  }
}

/** "More" in the menu: items with no (or a deleted) category. */
export const NO_CATEGORY_ID = '00000000-0000-0000-0000-000000000000'

/** WhatsApp lists show at most 10 rows. */
const LIST_ROWS = INTERACTIVE_LIMITS.maxListRowsTotal

/**
 * What a customer gets for the keyword: categories to pick from, or
 * the items straight away when there are no categories (or only one).
 * Null when nothing is on sale.
 */
export function buildCatalogMenu(
  categories: CatalogCategory[],
  items: CatalogItem[],
  intro: string,
  businessName?: string | null,
): InteractiveListPayload | null {
  const live = items.filter((i) => i.active)
  if (live.length === 0) return null
  const used = categories.filter((c) => live.some((i) => i.categoryId === c.id))
  const uncategorised = live.filter((i) => !i.categoryId || !used.some((c) => c.id === i.categoryId))
  const body = cut(intro.trim() || 'Here is what we offer. Tap below to browse.', INTERACTIVE_LIMITS.bodyMaxLength)
  const header = businessName ? cut(businessName, INTERACTIVE_LIMITS.headerTextMaxLength) : undefined

  if (used.length <= 1) {
    return {
      kind: 'list',
      body,
      ...(header ? { header } : {}),
      button_label: 'View items',
      sections: [{ rows: live.slice(0, LIST_ROWS).map(itemRow) }],
      ...(live.length > LIST_ROWS ? { footer: `Showing ${LIST_ROWS} of ${live.length}. Ask us for more.` } : {}),
    }
  }

  const rows: InteractiveListRow[] = used.map((c) => {
    const count = live.filter((i) => i.categoryId === c.id).length
    return {
      id: catalogReplyId.category(c.id),
      title: c.name,
      description: `${count} ${count === 1 ? 'item' : 'items'}`,
    }
  })
  if (uncategorised.length) {
    rows.push({
      id: catalogReplyId.category(NO_CATEGORY_ID),
      title: 'More',
      description: `${uncategorised.length} ${uncategorised.length === 1 ? 'item' : 'items'}`,
    })
  }
  return {
    kind: 'list',
    body,
    ...(header ? { header } : {}),
    button_label: 'Categories',
    sections: [{ rows: rows.slice(0, LIST_ROWS) }],
  }
}

export function buildCategoryItems(
  category: { id: string; name: string },
  items: CatalogItem[],
  categories: CatalogCategory[],
): InteractiveListPayload | null {
  const live = items.filter((i) => i.active)
  const inCategory =
    category.id === NO_CATEGORY_ID
      ? live.filter((i) => !i.categoryId || !categories.some((c) => c.id === i.categoryId))
      : live.filter((i) => i.categoryId === category.id)
  if (inCategory.length === 0) return null
  return {
    kind: 'list',
    body: cut(`${category.name}: tap an item to see photos, price and details.`, INTERACTIVE_LIMITS.bodyMaxLength),
    button_label: 'View items',
    sections: [{ rows: inCategory.slice(0, LIST_ROWS).map(itemRow) }],
    ...(inCategory.length > LIST_ROWS
      ? { footer: `Showing ${LIST_ROWS} of ${inCategory.length}. Ask us for more.` }
      : {}),
  }
}

/** The payment line for one item, GST included in the amount. */
export function paymentItemFor(item: CatalogItem, quantity = 1) {
  return {
    name: item.name,
    amount: customerPrice(item),
    quantity,
    catalog_item_id: item.id,
    gst_rate: item.gstRate,
    hsn_sac: item.hsnSac,
  }
}
