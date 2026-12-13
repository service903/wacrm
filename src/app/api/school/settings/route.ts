// /api/school/settings - school tools on or off (migration 102).
// GET for any member, PUT for admin+.

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const { data, error } = await supabaseAdmin().from('school_settings').select('enabled').eq('account_id', accountId).maybeSingle()
    if (error) return NextResponse.json({ error: 'Has migration 102 been run in Supabase?' }, { status: 500 })
    return NextResponse.json({ enabled: Boolean((data as { enabled?: boolean } | null)?.enabled) })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    const body = (await request.json().catch(() => ({}))) as { enabled?: unknown }
    const enabled = body.enabled === true
    const { error } = await supabaseAdmin()
      .from('school_settings')
      .upsert({ account_id: accountId, enabled, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
    if (error) return NextResponse.json({ error: 'Could not save. Has migration 102 been run in Supabase?' }, { status: 500 })
    return NextResponse.json({ enabled })
  } catch (err) {
    return toErrorResponse(err)
  }
}
