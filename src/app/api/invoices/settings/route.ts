// ============================================================
// /api/invoices/settings - the seller details printed on invoices
// (migration 070). GET any member, PUT admin+.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { forgetStoredPdfs, rowToSettings, SETTINGS_COLUMNS } from '@/lib/invoices/issue'
import { parseSettings } from '@/lib/invoices/settings'
import { DEFAULT_FOLLOWUP_DAYS, parseFollowupDays } from '@/lib/quotations/followup'
import { quoteSigningOn } from '@/lib/quotations/quotes'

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
    if (!data) return NextResponse.json({ settings: null })
    // Read on its own, so invoices keep working before migration 114.
    const { data: extra } = await supabase
      .from('invoice_settings')
      .select('quote_followup_days')
      .eq('account_id', accountId)
      .maybeSingle()
    const quoteFollowupDays = (extra as { quote_followup_days?: number } | null)?.quote_followup_days ?? DEFAULT_FOLLOWUP_DAYS
    const quoteSign = await quoteSigningOn(supabase, accountId)
    // Also read on its own: the column is new in migration 128.
    const { data: receipts } = await supabase.from('invoice_settings').select('receipt_auto').eq('account_id', accountId).maybeSingle()
    const receiptAuto = (receipts as { receipt_auto?: boolean } | null)?.receipt_auto === true
    return NextResponse.json({ settings: { ...rowToSettings(data), quoteFollowupDays, quoteSign, receiptAuto } })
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
    const followupDays = body.quoteFollowupDays === undefined ? undefined : parseFollowupDays(body.quoteFollowupDays)
    if (followupDays === null) return NextResponse.json({ error: 'Follow-up days must be from 0 to 60.' }, { status: 400 })
    const { data: before } = await supabase.from('invoice_settings').select('*').eq('account_id', accountId).maybeSingle()
    const { error } = await supabase
      .from('invoice_settings')
      .upsert({ account_id: accountId, ...parsed.row, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) {
      console.error('[invoices] saving settings failed:', error)
      return NextResponse.json({ error: 'Could not save invoice settings.' }, { status: 500 })
    }
    if (followupDays !== undefined) {
      const { error: followupError } = await supabase
        .from('invoice_settings')
        .update({ quote_followup_days: followupDays })
        .eq('account_id', accountId)
      if (followupError) {
        console.error('[invoices] saving follow-up days failed:', followupError)
        return NextResponse.json({ error: 'Saved, except the follow-up days. Has migration 114 been run in Supabase?' }, { status: 500 })
      }
    }
    if (typeof body.quoteSign === 'boolean' && body.quoteSign !== (await quoteSigningOn(supabase, accountId))) {
      const { error: signError } = await supabase
        .from('invoice_settings')
        .update({ quote_sign: body.quoteSign })
        .eq('account_id', accountId)
      if (signError) {
        console.error('[invoices] saving quotation signing failed:', signError)
        return NextResponse.json({ error: 'Saved, except quotation signing. Has migration 115 been run in Supabase?' }, { status: 500 })
      }
    }
    if (typeof body.receiptAuto === 'boolean') {
      const { error: receiptError } = await supabase
        .from('invoice_settings')
        .update({ receipt_auto: body.receiptAuto })
        .eq('account_id', accountId)
      if (receiptError) {
        console.error('[invoices] saving the receipt setting failed:', receiptError)
        return NextResponse.json({ error: 'Saved, except the receipt setting. Has migration 128 been run in Supabase?' }, { status: 500 })
      }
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
