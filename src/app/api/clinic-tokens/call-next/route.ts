// /api/clinic-tokens/call-next - calls the next patient (migration 101):
// the first one at the clinic, else the first booked. Agent+.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { applyTokenAction } from '@/lib/clinic/reception'
import { nextToCall, TOKEN_COLUMNS, type ClinicToken } from '@/lib/clinic/tokens'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (typeof body.date !== 'string' || !DATE_RE.test(body.date) || typeof body.session !== 'string') {
      return NextResponse.json({ error: 'Choose a session.' }, { status: 400 })
    }
    const db = supabaseAdmin()
    const { data } = await db
      .from('clinic_tokens')
      .select(TOKEN_COLUMNS)
      .eq('account_id', accountId)
      .eq('session_date', body.date)
      .eq('session_key', body.session)
    const tokens = (data ?? []) as ClinicToken[]
    const next = nextToCall(tokens)
    if (!next) {
      // Nobody left: finish the patient with the doctor.
      const current = tokens.find((t) => t.status === 'called')
      if (current) await applyTokenAction(db, current, 'done')
      return NextResponse.json({ error: 'No one is waiting.' }, { status: 400 })
    }
    const res = await applyTokenAction(db, next, 'call')
    if (res.error) return NextResponse.json({ error: res.error }, { status: 409 })
    return NextResponse.json({ token_no: next.token_no })
  } catch (err) {
    return toErrorResponse(err)
  }
}
