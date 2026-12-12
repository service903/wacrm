import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { isFeatureKey } from '@/lib/features/features'

/**
 * GET /api/account/features - which features are switched off for the
 * caller's account (migration 094), so menus can hide them. The
 * platform operator is never limited.
 */
export async function GET() {
  try {
    const { supabase, access } = await getCurrentAccount({ allowBlocked: true })
    if (access.isPlatformAdmin) return NextResponse.json({ disabled: [] })
    const { data, error } = await supabase.rpc('my_disabled_features')
    const disabled = !error && Array.isArray(data) ? (data as unknown[]).filter(isFeatureKey) : []
    return NextResponse.json({ disabled }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
