// /api/esign/settings - the WhatsApp template for signing requests (admin+, migration 089).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const name = typeof body.template_name === 'string' ? body.template_name.trim().slice(0, 512) : ''
    const lang = typeof body.template_language === 'string' ? body.template_language.trim().slice(0, 20) : ''
    const { error } = await supabaseAdmin()
      .from('esign_settings')
      .upsert(
        { account_id: accountId, template_name: name || null, template_language: name ? lang || null : null, updated_at: new Date().toISOString() },
        { onConflict: 'account_id' },
      )
    if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
