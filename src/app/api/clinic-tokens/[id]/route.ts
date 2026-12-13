// /api/clinic-tokens/[id] - reception moves one token (migration 101):
// arrived, call, done, skip, cancel. Agent+.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { applyTokenAction, isTokenAction } from '@/lib/clinic/reception'
import { TOKEN_COLUMNS, type ClinicToken } from '@/lib/clinic/tokens'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const { accountId } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (!isTokenAction(body.action)) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    const db = supabaseAdmin()
    const { data } = await db.from('clinic_tokens').select(TOKEN_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const res = await applyTokenAction(db, data as ClinicToken, body.action)
    if (res.error) return NextResponse.json({ error: res.error }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
