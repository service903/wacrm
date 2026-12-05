// ============================================================
// /api/catalog/settings
//
//   PUT { browseEnabled, keywords, intro } - customer browsing by
//       keyword (admin+). GET is part of GET /api/catalog.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { parseSettingsInput, rowToSettings } from '@/lib/catalog/catalog'

export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseSettingsInput(body)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data, error } = await supabase
      .from('catalog_settings')
      .upsert({
        account_id: accountId,
        browse_enabled: parsed.value.browseEnabled,
        keywords: parsed.value.keywords,
        intro: parsed.value.intro,
        updated_at: new Date().toISOString(),
      })
      .select('browse_enabled, keywords, intro')
      .single()
    if (error || !data) return NextResponse.json({ error: 'Could not save the settings.' }, { status: 500 })
    return NextResponse.json({ settings: rowToSettings(data) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
