// ============================================================
// /api/catalog - products and services (migration 069).
//
//   GET   - categories, items, browse settings, and whether payments
//           are set up (so "Buy now" can be shown). Any member.
//   POST  - add an item (admin+).
//   PATCH { order: [itemId, ...] } - save the item order (admin+).
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { ITEM_COLUMNS, isUuid, parseItemInput, rowToItem, rowToSettings } from '@/lib/catalog/catalog'
import { loadCatalog } from '@/lib/catalog/send'
import { loadPaymentSettings } from '@/lib/payments/create-request'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    let catalog
    try {
      catalog = await loadCatalog(supabase, accountId)
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : 'Could not load the catalog.' }, { status: 500 })
    }
    const [{ data: settingsRow }, payments] = await Promise.all([
      supabase.from('catalog_settings').select('browse_enabled, keywords, intro').eq('account_id', accountId).maybeSingle(),
      loadPaymentSettings(supabase, accountId),
    ])
    return NextResponse.json({
      ...catalog,
      settings: rowToSettings(settingsRow),
      paymentsReady: payments !== null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseItemInput(body, accountId)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

    // New items go to the end of the list.
    const { data: last } = await supabase
      .from('catalog_items')
      .select('position')
      .eq('account_id', accountId)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle()

    const { data, error } = await supabase
      .from('catalog_items')
      .insert({
        ...parsed.value,
        account_id: accountId,
        position: (Number(last?.position) || 0) + 1,
        created_by: userId,
      })
      .select(ITEM_COLUMNS)
      .single()
    if (error || !data) {
      console.error('[catalog] insert failed:', error)
      return NextResponse.json({ error: 'Could not save the item.' }, { status: 500 })
    }
    return NextResponse.json({ item: rowToItem(data as Record<string, unknown>) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const order = Array.isArray(body.order) ? body.order.filter(isUuid).slice(0, 2000) : []
    if (order.length === 0) return NextResponse.json({ error: 'Nothing to reorder.' }, { status: 400 })
    const now = new Date().toISOString()
    const results = await Promise.all(
      order.map((id, i) =>
        supabase
          .from('catalog_items')
          .update({ position: i + 1, updated_at: now })
          .eq('id', id)
          .eq('account_id', accountId),
      ),
    )
    if (results.some((r) => r.error)) {
      return NextResponse.json({ error: 'Could not save the order.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
