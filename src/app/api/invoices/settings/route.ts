// ============================================================
// /api/invoices/settings - the seller details printed on invoices
// (migration 070). GET any member, PUT admin+.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { forgetStoredPdfs, rowToSettings, SETTINGS_COLUMNS } from '@/lib/invoices/issue'
import { parseSettings } from '@/lib/invoices/settings'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('invoice_settings')
      .select(SETTINGS_COLUMNS)
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) {
      return NextResponse.json(
        { error: 'Could not load invoice settings. Has migration 070 been run in Supabase?' },
        { status: 500 },
      )
    }
    return NextResponse.json({ settings: data ? rowToSettings(data) : null })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const parsed = parseSettings(body)
    if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 })
    const { data: before } = await supabase.from('invoice_settings').select('*').eq('account_id', accountId).maybeSingle()
    const { error } = await supabase
      .from('invoice_settings')
      .upsert({ account_id: accountId, ...parsed.row, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) {
      console.error('[invoices] saving settings failed:', error)
      return NextResponse.json({ error: 'Could not save invoice settings.' }, { status: 500 })
    }
    // A new title: stored PDFs are drawn again the next time they are opened.
    const old = (before as { gst_title?: string; brand_color?: string | null } | null) ?? null
    if ((old?.gst_title ?? 'tax_invoice') !== parsed.row.gst_title || (old?.brand_color ?? null) !== parsed.row.brand_color) {
      await forgetStoredPdfs(supabaseAdmin(), accountId)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
