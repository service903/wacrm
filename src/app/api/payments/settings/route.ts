// ============================================================
// /api/payments/settings - which WhatsApp payment configuration the
// inbox uses (migration 066). GET any member, PUT and DELETE admin+.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { CONFIG_NAME_MAX, isPaymentGateway } from '@/lib/payments/whatsapp-pay'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('payment_settings')
      .select('gateway, configuration_name, goods_type, auto_confirm, updated_at')
      .eq('account_id', accountId)
      .maybeSingle()
    if (error) {
      return NextResponse.json(
        { error: 'Could not load payment settings. Has migration 066 been run in Supabase?' },
        { status: 500 },
      )
    }
    return NextResponse.json({
      settings: data
        ? {
            gateway: data.gateway,
            configurationName: data.configuration_name,
            goodsType: data.goods_type,
            autoConfirm: data.auto_confirm,
            updatedAt: data.updated_at,
          }
        : null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const name = typeof body.configurationName === 'string' ? body.configurationName.trim() : ''
    if (!isPaymentGateway(body.gateway)) {
      return NextResponse.json({ error: 'Choose how customers pay.' }, { status: 400 })
    }
    if (!name || name.length > CONFIG_NAME_MAX) {
      return NextResponse.json(
        { error: `Enter the payment configuration name (up to ${CONFIG_NAME_MAX} characters).` },
        { status: 400 },
      )
    }
    const goodsType = body.goodsType === 'physical-goods' ? 'physical-goods' : 'digital-goods'
    const { error } = await supabase.from('payment_settings').upsert(
      {
        account_id: accountId,
        gateway: body.gateway,
        configuration_name: name,
        goods_type: goodsType,
        auto_confirm: body.autoConfirm !== false,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' },
    )
    if (error) {
      console.error('[payments] saving settings failed:', error)
      return NextResponse.json({ error: 'Could not save payment settings.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * DELETE - turn WhatsApp Pay off (admin+). Invoices and reminders then
 * send the "View and pay" link to the invoice page (UPI QR) instead.
 * Set it up again any time with PUT.
 */
export async function DELETE() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { error } = await supabase.from('payment_settings').delete().eq('account_id', accountId)
    if (error) {
      console.error('[payments] turning off failed:', error)
      return NextResponse.json({ error: 'Could not turn WhatsApp Pay off.' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
