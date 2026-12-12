import { NextResponse } from 'next/server'

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform'
import {
  DEFAULT_PLAN_FEATURES,
  FEATURES,
  isFeatureKey,
  loadPlanFeatureSettings,
} from '@/lib/features/features'
import { supabaseServiceRole } from '@/lib/supabase/admin'

/**
 * /api/platform/plans - which features each plan has, and its user limit
 * (migration 094). Operator only.
 *   GET    { features: [{key,label}], plans, planFeatures, planMaxUsers }
 *   PATCH  { plan, feature, enabled } | { plan, maxUsers: 1-500 }
 */

const PLANS = Object.keys(DEFAULT_PLAN_FEATURES)
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function GET() {
  try {
    await requirePlatformAdmin()
    const settings = await loadPlanFeatureSettings(supabaseServiceRole())
    return NextResponse.json({
      features: FEATURES.map((f) => ({ key: f.key, label: f.label })),
      plans: PLANS,
      ...settings,
    })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound()
    console.error('[platform/plans] load failed:', err)
    return NextResponse.json({ error: 'Could not load the plans.' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const me = await requirePlatformAdmin()
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const plan = typeof body?.plan === 'string' ? body.plan : ''
    if (!PLANS.includes(plan)) return NextResponse.json({ error: 'Unknown plan.' }, { status: 400 })

    const db = supabaseServiceRole()
    const current = await loadPlanFeatureSettings(db)
    let update: Record<string, unknown>
    if (isFeatureKey(body?.feature) && typeof body?.enabled === 'boolean') {
      const next = { ...current.planFeatures, [plan]: { ...current.planFeatures[plan], [body.feature]: body.enabled } }
      update = { plan_features: next }
    } else if ('maxUsers' in (body ?? {})) {
      const n = Number(body?.maxUsers)
      if (!Number.isInteger(n) || n < 1 || n > 500) {
        return NextResponse.json({ error: 'Users must be a whole number from 1 to 500.' }, { status: 400 })
      }
      update = { plan_max_users: { ...current.planMaxUsers, [plan]: n } }
    } else {
      return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 })
    }

    const { error } = await db
      .from('platform_settings')
      .update({ ...update, updated_at: new Date().toISOString() })
      .eq('id', true)
    if (error) throw new Error(error.message)
    console.info('[platform/plans] changed', { by: me.email, plan, update })
    return NextResponse.json({ success: true })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return notFound()
    console.error('[platform/plans] save failed:', err)
    return NextResponse.json({ error: 'Could not save. Has migration 094 been run in Supabase?' }, { status: 500 })
  }
}
