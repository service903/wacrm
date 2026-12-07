// ============================================================
// POST /api/stores/webhook/<token> - order webhooks from a connected
// Shopify or WooCommerce shop (Settings > Online store). Public: the
// unguessable token picks the shop and the HMAC signature proves the
// message came from it. See src/lib/stores/process.ts.
// ============================================================

import { NextResponse } from 'next/server'

import { handleStoreWebhook } from '@/lib/stores/process'

type Ctx = { params: Promise<{ token: string }> }

export async function POST(request: Request, { params }: Ctx) {
  const { token } = await params
  if (!token || token.length < 20 || token.length > 100) {
    return NextResponse.json({ error: 'Unknown store link' }, { status: 404 })
  }
  const rawBody = await request.text()
  if (rawBody.length > 1_000_000) {
    return NextResponse.json({ error: 'Too large' }, { status: 413 })
  }
  try {
    const outcome = await handleStoreWebhook({ token, headers: request.headers, rawBody })
    return NextResponse.json(outcome.body, { status: outcome.status })
  } catch (err) {
    console.error('[stores] webhook failed:', err)
    // 500 makes the shop retry later.
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500 })
  }
}
