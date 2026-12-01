// ============================================================
// /api/calls/settings - WhatsApp voice calling on/off for the
// connected number (admin+). Stored at Meta, not in our database.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getCallingSettings, setCallingEnabled } from '@/lib/calls/whatsapp-calls'
import { loadAccountWhatsApp } from '@/lib/whatsapp/account-config'

function message(err: unknown): string {
  return err instanceof Error ? err.message : 'Meta did not answer.'
}

export async function GET() {
  try {
    const { accountId } = await requireRole('admin')
    const wa = await loadAccountWhatsApp(accountId)
    if (!wa) return NextResponse.json({ connected: false })
    try {
      const settings = await getCallingSettings(wa)
      return NextResponse.json({ connected: true, enabled: settings.status === 'ENABLED' })
    } catch (err) {
      return NextResponse.json({ connected: true, enabled: false, error: message(err) })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as { enabled?: unknown }
    const wa = await loadAccountWhatsApp(accountId)
    if (!wa) return NextResponse.json({ error: 'Connect WhatsApp first.' }, { status: 400 })
    try {
      await setCallingEnabled({ ...wa, enabled: body.enabled === true })
    } catch (err) {
      return NextResponse.json({ error: message(err) }, { status: 400 })
    }
    return NextResponse.json({ enabled: body.enabled === true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
