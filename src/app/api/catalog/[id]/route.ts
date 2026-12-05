// ============================================================
// /api/catalog/[id]
//
//   PATCH  - save an item (admin+). Send the whole item, or only
//            { active } to show or hide it.
//   DELETE - delete an item and its photos and videos (admin+).
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { ITEM_COLUMNS, isUuid, parseItemInput, rowToItem, type CatalogMedia } from '@/lib/catalog/catalog'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

const BUCKET = 'chat-media'

/** Best effort: storage left behind is a tidiness issue, not an error. */
async function removeMedia(paths: string[]) {
  if (paths.length === 0) return
  const { error } = await supabaseAdmin().storage.from(BUCKET).remove(paths)
  if (error) console.warn('[catalog] removing media failed:', error.message)
}

export async function PATCH(request: Request, context: Ctx) {
  try {
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

    const { data: current } = await supabase
      .from('catalog_items')
      .select('media')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!current) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })

    let update: Record<string, unknown>
    const onlyActive = Object.keys(body).length === 1 && typeof body.active === 'boolean'
    if (onlyActive) {
      update = { active: body.active }
    } else {
      const parsed = parseItemInput(body, accountId)
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
      update = { ...parsed.value }
    }
    update.updated_at = new Date().toISOString()

    const { data, error } = await supabase
      .from('catalog_items')
      .update(update)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(ITEM_COLUMNS)
      .single()
    if (error || !data) {
      console.error('[catalog] update failed:', error)
      return NextResponse.json({ error: 'Could not save the item.' }, { status: 500 })
    }

    // Photos and videos taken off the item are deleted from storage.
    if (!onlyActive) {
      const kept = new Set(((update.media as CatalogMedia[]) ?? []).map((m) => m.path))
      const removed = ((current.media as CatalogMedia[] | null) ?? [])
        .map((m) => m?.path)
        .filter((p): p is string => typeof p === 'string' && p.startsWith(`account-${accountId}/catalog/`) && !kept.has(p))
      await removeMedia(removed)
    }
    return NextResponse.json({ item: rowToItem(data as Record<string, unknown>) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(_request: Request, context: Ctx) {
  try {
    const { id } = await context.params
    if (!isUuid(id)) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    const { supabase, accountId } = await requireRole('admin')
    const { data, error } = await supabase
      .from('catalog_items')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('media')
      .maybeSingle()
    if (error) return NextResponse.json({ error: 'Could not delete the item.' }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Item not found.' }, { status: 404 })
    const paths = ((data.media as CatalogMedia[] | null) ?? [])
      .map((m) => m?.path)
      .filter((p): p is string => typeof p === 'string' && p.startsWith(`account-${accountId}/catalog/`))
    await removeMedia(paths)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
