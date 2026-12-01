// ============================================================
// /api/facebook/lead-ads - connect Facebook Pages for Lead Ads (admin+).
//
//   GET    - can the button show (app id / config id), connected pages
//   POST   - { accessToken } or { code } from FB.login: connects every
//            page the person manages and subscribes it to new leads
//   DELETE - { id } disconnect a page
//
// Page tokens are encrypted and stay server-side (facebook_pages has no
// browser policies), so this route uses the service-role client after
// checking the caller's role and always filters by their account.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import {
  LEAD_ADS_SCOPES,
  exchangeForLongLivedUserToken,
  exchangeLoginCode,
  listManagedPages,
  subscribePageToLeads,
  unsubscribePage,
} from '@/lib/facebook/lead-ads'

const GRAPH_VERSION = 'v21.0'

function appConfig() {
  const appId = process.env.META_ES_APP_ID?.trim()
  const appSecret = process.env.META_ES_APP_SECRET?.trim()
  if (!appId || !appSecret) return null
  return { appId, appSecret, configId: process.env.META_LEADS_CONFIG_ID?.trim() || null }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong.'
}

async function listPages(accountId: string) {
  const { data, error } = await supabaseAdmin()
    .from('facebook_pages')
    .select('id, page_id, page_name, subscribed, last_lead_at, last_error, created_at')
    .eq('account_id', accountId)
    .order('created_at', { ascending: true })
  if (error) throw new Error('Could not load pages. Has migration 066 been run in Supabase?')
  return (data ?? []).map((p) => ({
    id: p.id,
    pageId: p.page_id,
    name: p.page_name,
    subscribed: p.subscribed,
    lastLeadAt: p.last_lead_at,
    lastError: p.last_error,
  }))
}

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const cfg = appConfig()
    return NextResponse.json({
      enabled: !!cfg,
      appId: cfg?.appId ?? null,
      configId: cfg?.configId ?? null,
      graphVersion: GRAPH_VERSION,
      scopes: LEAD_ADS_SCOPES,
      pages: cfg ? await listPages(accountId) : [],
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')
    const cfg = appConfig()
    if (!cfg) return NextResponse.json({ error: 'Facebook Lead Ads is not set up on this server.' }, { status: 400 })

    const body = (await request.json().catch(() => ({}))) as { accessToken?: unknown; code?: unknown }
    let userToken: string
    try {
      if (typeof body.code === 'string' && body.code.length > 10 && body.code.length < 2000) {
        userToken = await exchangeLoginCode({ appId: cfg.appId, appSecret: cfg.appSecret, code: body.code })
      } else if (
        typeof body.accessToken === 'string' &&
        body.accessToken.length > 20 &&
        body.accessToken.length < 2000
      ) {
        userToken = await exchangeForLongLivedUserToken({
          appId: cfg.appId,
          appSecret: cfg.appSecret,
          userToken: body.accessToken,
        })
      } else {
        return NextResponse.json({ error: 'Facebook login did not complete.' }, { status: 400 })
      }
    } catch (err) {
      return NextResponse.json({ error: `Facebook login failed: ${errorText(err)}` }, { status: 400 })
    }

    let pages
    try {
      pages = await listManagedPages(userToken)
    } catch (err) {
      return NextResponse.json({ error: `Could not read your Facebook Pages: ${errorText(err)}` }, { status: 400 })
    }
    if (pages.length === 0) {
      return NextResponse.json(
        { error: 'No Facebook Pages were shared. Log in again and tick the Pages that run your lead ads.' },
        { status: 400 },
      )
    }

    const db = supabaseAdmin()
    // A page belongs to one CRM account. Refuse pages another account owns.
    const { data: taken } = await db
      .from('facebook_pages')
      .select('page_id, account_id')
      .in('page_id', pages.map((p) => p.id))
    const takenElsewhere = new Set(
      (taken ?? []).filter((t) => t.account_id !== accountId).map((t) => t.page_id as string),
    )

    const results: Array<{ name: string; ok: boolean; error?: string }> = []
    for (const page of pages) {
      if (takenElsewhere.has(page.id)) {
        results.push({ name: page.name, ok: false, error: 'Connected to another CRM account.' })
        continue
      }
      let subscribed = false
      let lastError: string | null = null
      try {
        await subscribePageToLeads({ pageId: page.id, pageToken: page.accessToken })
        subscribed = true
      } catch (err) {
        lastError = errorText(err).slice(0, 500)
      }
      const { error } = await db.from('facebook_pages').upsert(
        {
          account_id: accountId,
          page_id: page.id,
          page_name: page.name.slice(0, 200),
          access_token: encrypt(page.accessToken),
          connected_by: userId,
          subscribed,
          last_error: lastError,
        },
        { onConflict: 'page_id' },
      )
      if (error) {
        console.error('[leads] saving page failed:', error)
        results.push({ name: page.name, ok: false, error: 'Could not save the page.' })
      } else {
        results.push({ name: page.name, ok: subscribed, error: lastError ?? undefined })
      }
    }

    return NextResponse.json({ results, pages: await listPages(accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as { id?: unknown }
    if (typeof body.id !== 'string') return NextResponse.json({ error: 'Missing page.' }, { status: 400 })
    const db = supabaseAdmin()
    const { data: page } = await db
      .from('facebook_pages')
      .select('id, page_id, access_token')
      .eq('id', body.id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!page) return NextResponse.json({ error: 'Page not found.' }, { status: 404 })
    try {
      await unsubscribePage({ pageId: page.page_id, pageToken: decrypt(page.access_token) })
    } catch (err) {
      // Still disconnect here; the token may already be revoked.
      console.warn('[leads] unsubscribe failed:', errorText(err))
    }
    await db.from('facebook_pages').delete().eq('id', page.id).eq('account_id', accountId)
    return NextResponse.json({ pages: await listPages(accountId) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
