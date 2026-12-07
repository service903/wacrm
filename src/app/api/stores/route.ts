// ============================================================
// /api/stores - Settings > Online store (migration 075). Admin+.
//
//   GET    - connected shops, their order webhook address, recent events
//   POST   - { platform, name } connect a shop
//   PATCH  - { id, ...changes } rename, pause, rules, signing secret
//   DELETE - { id } disconnect a shop
//
// store_connections keeps the signing secret (encrypted), so it has no
// browser policies: this route uses the service-role client after
// checking the caller's role, and always filters by their account.
// A WooCommerce secret is made here and shown once (and on "new secret");
// a Shopify secret is pasted in by the admin. Neither is ever read back.
// ============================================================

import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { encrypt } from '@/lib/whatsapp/encryption'
import { isStorePlatform, sanitizeRules } from '@/lib/stores/orders'

const MIGRATION_HINT = 'Could not load online stores. Has migration 075 been run in Supabase?'
const MAX_SHOPS = 5

function baseUrl(request: Request): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim()
  if (explicit) return explicit.replace(/\/+$/, '')
  return new URL(request.url).origin
}

function newToken(): string {
  return randomBytes(24).toString('base64url')
}

function newSecret(): string {
  return randomBytes(24).toString('base64url')
}

function cleanName(v: unknown): string {
  return typeof v === 'string' ? v.trim().slice(0, 80) : ''
}

function cleanCountryCode(v: unknown): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const digits = String(v).replace(/\D/g, '')
  return digits.length >= 1 && digits.length <= 4 ? digits : null
}

export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const db = supabaseAdmin()
    const { data: shops, error } = await db
      .from('store_connections')
      .select('id, platform, name, token, secret, enabled, country_code, tag_name, rules, last_event_at, last_error, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })
    if (error) return NextResponse.json({ error: MIGRATION_HINT }, { status: 500 })

    const { data: events } = await db
      .from('store_events')
      .select('id, connection_id, event, order_number, customer_name, total, status, detail, conversation_id, run_at, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(30)

    const base = baseUrl(request)
    return NextResponse.json({
      shops: (shops ?? []).map((s) => ({
        id: s.id,
        platform: s.platform,
        name: s.name,
        enabled: s.enabled,
        countryCode: s.country_code,
        tagName: s.tag_name,
        rules: sanitizeRules(s.rules, s.platform),
        hasSecret: Boolean(s.secret),
        webhookUrl: `${base}/api/stores/webhook/${s.token}`,
        lastEventAt: s.last_event_at,
        lastError: s.last_error,
      })),
      events: (events ?? []).map((e) => ({
        id: e.id,
        shopId: e.connection_id,
        event: e.event,
        orderNumber: e.order_number,
        customerName: e.customer_name,
        total: e.total,
        status: e.status,
        detail: e.detail,
        conversationId: e.conversation_id,
        runAt: e.run_at,
        createdAt: e.created_at,
      })),
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (!isStorePlatform(body.platform)) {
      return NextResponse.json({ error: 'Choose Shopify or WooCommerce.' }, { status: 400 })
    }
    const name = cleanName(body.name)
    if (!name) return NextResponse.json({ error: 'Enter the shop name.' }, { status: 400 })

    const db = supabaseAdmin()
    const { count } = await db
      .from('store_connections')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
    if ((count ?? 0) >= MAX_SHOPS) {
      return NextResponse.json({ error: `You can connect up to ${MAX_SHOPS} shops.` }, { status: 400 })
    }

    // WooCommerce lets us choose the secret; Shopify shows its own one to paste in.
    const secret = body.platform === 'woocommerce' ? newSecret() : null
    const { data, error } = await db
      .from('store_connections')
      .insert({
        account_id: accountId,
        platform: body.platform,
        name,
        token: newToken(),
        secret: secret ? encrypt(secret) : null,
        created_by: userId,
      })
      .select('id')
      .single()
    if (error || !data) {
      console.error('[stores] connecting a shop failed:', error)
      return NextResponse.json({ error: MIGRATION_HINT }, { status: 500 })
    }
    return NextResponse.json({ id: data.id, secret })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return NextResponse.json({ error: 'Missing shop.' }, { status: 400 })

    const db = supabaseAdmin()
    const { data: shop } = await db
      .from('store_connections')
      .select('id, platform')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!shop) return NextResponse.json({ error: 'Shop not found.' }, { status: 404 })

    const patch: Record<string, unknown> = {}
    let shownSecret: string | null = null

    if ('name' in body) {
      const name = cleanName(body.name)
      if (!name) return NextResponse.json({ error: 'Enter the shop name.' }, { status: 400 })
      patch.name = name
    }
    if ('enabled' in body) patch.enabled = body.enabled === true
    if ('countryCode' in body) {
      const cc = cleanCountryCode(body.countryCode)
      if (!cc) return NextResponse.json({ error: 'Enter a country code like 91.' }, { status: 400 })
      patch.country_code = cc
    }
    if ('tagName' in body) {
      patch.tag_name = typeof body.tagName === 'string' && body.tagName.trim() ? body.tagName.trim().slice(0, 50) : null
    }
    if ('rules' in body) patch.rules = sanitizeRules(body.rules, shop.platform)
    if ('secret' in body) {
      const secret = typeof body.secret === 'string' ? body.secret.trim() : ''
      if (secret.length < 10 || secret.length > 200) {
        return NextResponse.json({ error: 'Paste the full signing secret.' }, { status: 400 })
      }
      patch.secret = encrypt(secret)
      patch.last_error = null
    }
    if (body.regenerateSecret === true && shop.platform === 'woocommerce') {
      shownSecret = newSecret()
      patch.secret = encrypt(shownSecret)
      patch.last_error = null
    }
    if (Object.keys(patch).length === 0) return NextResponse.json({ ok: true })

    const { error } = await db.from('store_connections').update(patch).eq('id', id).eq('account_id', accountId)
    if (error) {
      console.error('[stores] saving a shop failed:', error)
      return NextResponse.json({ error: 'Could not save the shop.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true, secret: shownSecret })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const id = typeof body.id === 'string' ? body.id : ''
    if (!id) return NextResponse.json({ error: 'Missing shop.' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('store_connections')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
    if (error) return NextResponse.json({ error: 'Could not disconnect the shop.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
