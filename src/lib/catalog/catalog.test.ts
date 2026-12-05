import { describe, expect, it } from 'vitest'

import { validateInteractivePayload } from '@/lib/whatsapp/interactive'
import {
  NO_CATEGORY_ID,
  buildCatalogMenu,
  buildCategoryItems,
  buildItemCard,
  catalogReplyId,
  customerPrice,
  discountPercent,
  gstBreakup,
  itemCardBody,
  matchesKeyword,
  parseCatalogReplyId,
  parseItemInput,
  parseMedia,
  parseSettingsInput,
  paymentItemFor,
  priceLabel,
  type CatalogItem,
} from './catalog'

const ACCOUNT = '11111111-1111-1111-1111-111111111111'
const OTHER = '22222222-2222-2222-2222-222222222222'
const ITEM_ID = '33333333-3333-3333-3333-333333333333'
const CAT_A = '44444444-4444-4444-4444-444444444444'
const CAT_B = '55555555-5555-5555-5555-555555555555'
const STORE = 'https://abc.supabase.co/storage/v1/object/public/chat-media/'

function media(path: string, type: 'image' | 'video' = 'image') {
  return { type, url: `${STORE}${path}`, path }
}

function item(over: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id: ITEM_ID,
    categoryId: null,
    kind: 'product',
    name: 'Company registration',
    description: 'Private limited company, all filings included.',
    sku: null,
    price: 1499900,
    mrp: null,
    unit: null,
    priceIncludesGst: true,
    gstRate: 18,
    hsnSac: '998231',
    stock: null,
    active: true,
    media: [],
    position: 1,
    ...over,
  }
}

describe('gstBreakup', () => {
  it('splits a price that includes GST', () => {
    expect(gstBreakup(118000, 18, true)).toEqual({ taxable: 100000, gst: 18000, total: 118000 })
  })
  it('adds GST to a price without it', () => {
    expect(gstBreakup(100000, 18, false)).toEqual({ taxable: 100000, gst: 18000, total: 118000 })
  })
  it('rounds to the paisa', () => {
    expect(gstBreakup(9999, 5, true)).toEqual({ taxable: 9523, gst: 476, total: 9999 })
    expect(gstBreakup(9999, 0.25, false).total).toBe(10024)
  })
  it('leaves zero rated prices alone', () => {
    expect(gstBreakup(5000, 0, false)).toEqual({ taxable: 5000, gst: 0, total: 5000 })
  })
})

describe('prices', () => {
  it('labels prices with and without GST', () => {
    expect(priceLabel(item({ price: 450000 }))).toBe('₹4,500')
    expect(priceLabel(item({ price: 100000, priceIncludesGst: false, unit: 'month' }))).toBe('₹1,000 / month + 18% GST')
  })
  it('works out the discount from MRP', () => {
    expect(discountPercent(item({ price: 80000, mrp: 100000 }))).toBe(20)
    expect(discountPercent(item({ price: 100000, mrp: 90000 }))).toBeNull()
  })
  it('charges the customer the GST inclusive price', () => {
    expect(customerPrice(item({ price: 100000, priceIncludesGst: false }))).toBe(118000)
    expect(paymentItemFor(item({ price: 100000, priceIncludesGst: false }), 2)).toMatchObject({
      name: 'Company registration',
      amount: 118000,
      quantity: 2,
      catalog_item_id: ITEM_ID,
      gst_rate: 18,
    })
  })
})

describe('parseMedia', () => {
  it('accepts this account\'s catalog uploads', () => {
    const m = media(`account-${ACCOUNT}/catalog/1-a.jpg`)
    expect(parseMedia([m], ACCOUNT)).toEqual({ ok: true, value: [m] })
  })
  it('rejects other accounts, other folders and odd links', () => {
    expect(parseMedia([media(`account-${OTHER}/catalog/1-a.jpg`)], ACCOUNT).ok).toBe(false)
    expect(parseMedia([media(`account-${ACCOUNT}/1-a.jpg`)], ACCOUNT).ok).toBe(false)
    expect(parseMedia([media(`account-${ACCOUNT}/catalog/../x.jpg`)], ACCOUNT).ok).toBe(false)
    expect(
      parseMedia([{ type: 'image', url: `http://evil.test/${ACCOUNT}`, path: `account-${ACCOUNT}/catalog/a.jpg` }], ACCOUNT).ok,
    ).toBe(false)
    expect(parseMedia([{ ...media(`account-${ACCOUNT}/catalog/a.pdf`), type: 'document' }], ACCOUNT).ok).toBe(false)
  })
  it('allows at most 10', () => {
    const many = Array.from({ length: 11 }, (_, i) => media(`account-${ACCOUNT}/catalog/${i}.jpg`))
    expect(parseMedia(many, ACCOUNT).ok).toBe(false)
  })
})

describe('parseItemInput', () => {
  const base = { name: ' Tally course ', price: '4,999', gstRate: 18, kind: 'service' }
  it('reads a valid item', () => {
    const r = parseItemInput({ ...base, mrp: '6000', hsnSac: '999293', stock: '', unit: 'month' }, ACCOUNT)
    expect(r).toMatchObject({
      ok: true,
      value: { name: 'Tally course', price: 499900, mrp: 600000, kind: 'service', stock: null, unit: 'month', gst_rate: 18 },
    })
  })
  it('rejects bad values', () => {
    expect(parseItemInput({ ...base, name: '' }, ACCOUNT).ok).toBe(false)
    expect(parseItemInput({ ...base, price: 'abc' }, ACCOUNT).ok).toBe(false)
    expect(parseItemInput({ ...base, price: '600000' }, ACCOUNT).ok).toBe(false)
    expect(parseItemInput({ ...base, gstRate: 15 }, ACCOUNT).ok).toBe(false)
    expect(parseItemInput({ ...base, hsnSac: '12' }, ACCOUNT).ok).toBe(false)
    expect(parseItemInput({ ...base, stock: '-1' }, ACCOUNT).ok).toBe(false)
    expect(parseItemInput({ ...base, categoryId: 'nope' }, ACCOUNT).ok).toBe(false)
  })
})

describe('settings and keywords', () => {
  it('matches the keyword loosely', () => {
    expect(matchesKeyword(' Catalog! ', ['catalog'])).toBe(true)
    expect(matchesKeyword('show me the catalog', ['catalog'])).toBe(false)
    expect(matchesKeyword('price list', ['catalog', 'Price List'])).toBe(true)
  })
  it('cleans keywords', () => {
    expect(parseSettingsInput({ browseEnabled: true, keywords: ['Catalog', 'catalog', ' Menu '], intro: 'Hi' })).toEqual({
      ok: true,
      value: { browseEnabled: true, keywords: ['catalog', 'menu'], intro: 'Hi' },
    })
    expect(parseSettingsInput({ keywords: [] }).ok).toBe(false)
  })
})

describe('reply ids', () => {
  it('round trips', () => {
    expect(parseCatalogReplyId(catalogReplyId.buy(ITEM_ID))).toEqual({ action: 'buy', itemId: ITEM_ID })
    expect(parseCatalogReplyId(catalogReplyId.category(CAT_A))).toEqual({ action: 'category', categoryId: CAT_A })
    expect(parseCatalogReplyId(catalogReplyId.menu())).toEqual({ action: 'menu' })
  })
  it('ignores anything else', () => {
    expect(parseCatalogReplyId('menu_1')).toBeNull()
    expect(parseCatalogReplyId('cat:buy:123')).toBeNull()
    expect(parseCatalogReplyId(null)).toBeNull()
  })
})

describe('item card', () => {
  it('shows the cover, price, saving and buttons', () => {
    const cover = media(`account-${ACCOUNT}/catalog/1-a.mp4`, 'video')
    const card = buildItemCard(item({ price: 80000, mrp: 100000, media: [cover] }), { canBuy: true })
    expect(card.header_media).toEqual({ type: 'video', link: cover.url })
    expect(card.body).toContain('*Company registration*')
    expect(card.body).toContain('~₹1,000~  (20% off)')
    expect(card.footer).toBe('Price includes GST')
    expect(card.buttons.map((b) => b.title)).toEqual(['Buy now', 'Ask a question'])
    expect(validateInteractivePayload(card)).toEqual({ ok: true })
  })
  it('drops Buy now when payments are off or stock is out', () => {
    expect(buildItemCard(item(), { canBuy: false }).buttons).toHaveLength(1)
    const out = item({ stock: 0 })
    expect(buildItemCard(out, { canBuy: true }).buttons).toHaveLength(1)
    expect(itemCardBody(out)).toContain('Out of stock')
  })
  it('keeps the body within WhatsApp\'s limit', () => {
    expect(itemCardBody(item({ description: 'x'.repeat(2000) })).length).toBeLessThanOrEqual(1024)
  })
})

describe('browse menus', () => {
  const cats = [
    { id: CAT_A, name: 'Registrations', position: 1 },
    { id: CAT_B, name: 'Empty', position: 2 },
  ]
  it('lists items straight away with one category or none', () => {
    const menu = buildCatalogMenu(cats, [item({ categoryId: CAT_A })], '')
    expect(menu?.sections[0].rows[0]).toMatchObject({ id: catalogReplyId.item(ITEM_ID), title: 'Company registration' })
    expect(validateInteractivePayload(menu)).toEqual({ ok: true })
  })
  it('lists categories when there are several, with a More row', () => {
    const items = [
      item({ categoryId: CAT_A }),
      item({ id: '66666666-6666-6666-6666-666666666666', categoryId: CAT_B }),
      item({ id: '77777777-7777-7777-7777-777777777777', categoryId: null }),
    ]
    const menu = buildCatalogMenu(cats, items, 'Welcome!')
    expect(menu?.body).toBe('Welcome!')
    expect(menu?.sections[0].rows.map((r) => r.title)).toEqual(['Registrations', 'Empty', 'More'])
    expect(validateInteractivePayload(menu)).toEqual({ ok: true })
    const more = buildCategoryItems({ id: NO_CATEGORY_ID, name: 'More' }, items, cats)
    expect(more?.sections[0].rows).toHaveLength(1)
  })
  it('hides inactive items and caps lists at 10 rows', () => {
    expect(buildCatalogMenu([], [item({ active: false })], '')).toBeNull()
    const many = Array.from({ length: 12 }, (_, i) =>
      item({ id: `8888888${i.toString(16)}-8888-8888-8888-888888888888`.slice(-36), name: `Item ${i}` }),
    )
    const menu = buildCatalogMenu([], many, '')
    expect(menu?.sections[0].rows).toHaveLength(10)
    expect(menu?.footer).toContain('10 of 12')
  })
})
