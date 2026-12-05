// ============================================================
// /api/catalog/categories (admin+)
//
//   POST   { name }              - add a category
//   PATCH  { id, name }          - rename
//   PATCH  { order: [id, ...] }  - save the order
//   DELETE ?id=                  - delete; its items move to "no category"
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { isUuid, parseCategoryName } from '@/lib/catalog/catalog'

const DUPLICATE = '23505'

export async function POST(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const name = parseCategoryName(body.name)
    if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 })
    const { data: last } = await supabase
      .from('catalog_categories')
      .select('position')
      .eq('account_id', accountId)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle()
    const { data, error } = await supabase
      .from('catalog_categories')
      .insert({ account_id: accountId, name: name.value, position: (Number(last?.position) || 0) + 1 })
      .select('id, name, position')
      .single()
    if (error?.code === DUPLICATE) {
      return NextResponse.json({ error: 'A category with this name already exists.' }, { status: 400 })
    }
    if (error || !data) return NextResponse.json({ error: 'Could not add the category.' }, { status: 500 })
    return NextResponse.json({ category: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const now = new Date().toISOString()

    if (Array.isArray(body.order)) {
      const order = body.order.filter(isUuid).slice(0, 500)
      const results = await Promise.all(
        order.map((id, i) =>
          supabase
            .from('catalog_categories')
            .update({ position: i + 1, updated_at: now })
            .eq('id', id)
            .eq('account_id', accountId),
        ),
      )
      if (results.some((r) => r.error)) return NextResponse.json({ error: 'Could not save the order.' }, { status: 500 })
      return NextResponse.json({ ok: true })
    }

    if (!isUuid(body.id)) return NextResponse.json({ error: 'Category not found.' }, { status: 404 })
    const name = parseCategoryName(body.name)
    if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 })
    const { data, error } = await supabase
      .from('catalog_categories')
      .update({ name: name.value, updated_at: now })
      .eq('id', body.id)
      .eq('account_id', accountId)
      .select('id, name, position')
      .maybeSingle()
    if (error?.code === DUPLICATE) {
      return NextResponse.json({ error: 'A category with this name already exists.' }, { status: 400 })
    }
    if (error) return NextResponse.json({ error: 'Could not rename the category.' }, { status: 500 })
    if (!data) return NextResponse.json({ error: 'Category not found.' }, { status: 404 })
    return NextResponse.json({ category: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const id = new URL(request.url).searchParams.get('id')
    if (!isUuid(id)) return NextResponse.json({ error: 'Category not found.' }, { status: 404 })
    const { error } = await supabase.from('catalog_categories').delete().eq('id', id).eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not delete the category.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
