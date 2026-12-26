// Feature switches: which parts of the CRM each plan (and each customer)
// gets. Plans live in platform_settings.plan_features, per customer
// overrides in accounts.feature_overrides (migration 094). A feature
// that is not listed as false is on, so nothing is lost before the
// migration runs. Pure apart from the loaders at the bottom.

import type { SupabaseClient } from '@supabase/supabase-js'

export type FeatureKey =
  | 'email'
  | 'tasks'
  | 'calendar'
  | 'pipelines'
  | 'broadcasts'
  | 'email_marketing'
  | 'automations'
  | 'flows'
  | 'catalog'
  | 'quotations'
  | 'invoices'
  | 'compliance'
  | 'news'
  | 'ads'
  | 'ai_agent'
  | 'clinic_tokens'
  | 'school'
  | 'projects'
  | 'documents'
  | 'expenses'

export interface FeatureDef {
  key: FeatureKey
  label: string
  /** Pages (and everything under them). */
  pages: string[]
  /** Signed in API routes (and everything under them). */
  apis: string[]
}

export const FEATURES: readonly FeatureDef[] = [
  { key: 'email', label: 'Email inbox', pages: ['/email'], apis: ['/api/email'] },
  { key: 'email_marketing', label: 'Email marketing', pages: ['/email-marketing'], apis: ['/api/email/campaigns', '/api/email/lists', '/api/email/series'] },
  { key: 'tasks', label: 'Tasks and reminders', pages: ['/tasks'], apis: ['/api/tasks'] },
  { key: 'calendar', label: 'Calendar and online booking', pages: ['/calendar'], apis: ['/api/appointments', '/api/booking-settings'] },
  { key: 'pipelines', label: 'Pipelines (deals)', pages: ['/pipelines'], apis: ['/api/deals', '/api/deal-checklists'] },
  { key: 'broadcasts', label: 'Broadcasts', pages: ['/broadcasts'], apis: ['/api/broadcasts'] },
  { key: 'automations', label: 'Automations', pages: ['/automations', '/campaigns'], apis: ['/api/automations', '/api/journeys'] },
  { key: 'flows', label: 'Chatbot flows and forms', pages: ['/flows', '/forms'], apis: ['/api/flows', '/api/forms'] },
  { key: 'catalog', label: 'Catalog', pages: ['/catalog'], apis: ['/api/catalog', '/api/stores'] },
  { key: 'quotations', label: 'Quotations', pages: ['/quotations'], apis: ['/api/quotations'] },
  { key: 'invoices', label: 'Invoices and payments', pages: ['/invoices'], apis: ['/api/invoices', '/api/payments'] },
  { key: 'compliance', label: 'Compliance reminders', pages: ['/compliance'], apis: ['/api/compliance'] },
  { key: 'news', label: 'News and updates', pages: ['/news'], apis: ['/api/news'] },
  { key: 'clinic_tokens', label: 'Clinic tokens', pages: ['/tokens'], apis: ['/api/clinic-tokens'] },
  { key: 'school', label: 'School tools', pages: ['/school'], apis: ['/api/school'] },
  { key: 'projects', label: 'Projects', pages: ['/projects'], apis: ['/api/projects'] },
  { key: 'documents', label: 'Documents', pages: ['/documents'], apis: ['/api/drive'] },
  { key: 'expenses', label: 'Expenses', pages: ['/expenses'], apis: ['/api/expenses'] },
  { key: 'ads', label: 'Lead ads', pages: ['/ads'], apis: ['/api/ads'] },
  {
    key: 'ai_agent',
    label: 'AI agent',
    pages: ['/agents'],
    apis: ['/api/ai/autoreply', '/api/ai/config', '/api/ai/knowledge', '/api/ai/playground', '/api/ai/test'],
  },
]

export const FEATURE_KEYS: readonly FeatureKey[] = FEATURES.map((f) => f.key)

export function isFeatureKey(v: unknown): v is FeatureKey {
  return typeof v === 'string' && (FEATURE_KEYS as readonly string[]).includes(v)
}

/** Everything on until the operator switches features off per plan. */
export const DEFAULT_PLAN_FEATURES: Record<string, Partial<Record<FeatureKey, boolean>>> = {
  starter: {},
  growth: {},
}
export const DEFAULT_PLAN_MAX_USERS: Record<string, number> = { starter: 3, growth: 10 }

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`)

/**
 * The feature a path belongs to, or null. Background routes (cron,
 * engine) and public routes are never gated here: they carry no user.
 * The longest match wins, so /api/email/campaigns is email marketing.
 */
export function featureForPath(pathname: string): FeatureKey | null {
  let best: { key: FeatureKey; len: number } | null = null
  for (const f of FEATURES) {
    for (const base of [...f.pages, ...f.apis]) {
      if (under(pathname, base) && (!best || base.length > best.len)) best = { key: f.key, len: base.length }
    }
  }
  return best?.key ?? null
}

type Switches = Partial<Record<string, unknown>>

/** Features that are off: plan list, then the customer's own overrides. */
export function disabledFeatures(planSwitches: Switches | null | undefined, overrides: Switches | null | undefined): FeatureKey[] {
  const merged: Switches = { ...(planSwitches ?? {}), ...(overrides ?? {}) }
  return FEATURE_KEYS.filter((k) => merged[k] === false)
}

/** Only known features with true/false; anything else is dropped. */
export function cleanSwitches(v: unknown): Partial<Record<FeatureKey, boolean>> {
  const out: Partial<Record<FeatureKey, boolean>> = {}
  if (!v || typeof v !== 'object') return out
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (isFeatureKey(k) && typeof val === 'boolean') out[k] = val
  }
  return out
}

export const FEATURE_OFF_MESSAGE = 'This feature is not in your plan. Contact Legalright to upgrade.'

// ------------------------------------------------------------
// Loaders (service role client)
// ------------------------------------------------------------

export interface PlanFeatureSettings {
  planFeatures: Record<string, Partial<Record<FeatureKey, boolean>>>
  planMaxUsers: Record<string, number>
}

export async function loadPlanFeatureSettings(db: SupabaseClient): Promise<PlanFeatureSettings> {
  const { data } = await db.from('platform_settings').select('*').maybeSingle()
  const rawPlans = (data?.plan_features ?? null) as Record<string, unknown> | null
  const planFeatures: PlanFeatureSettings['planFeatures'] = {}
  for (const plan of Object.keys(DEFAULT_PLAN_FEATURES)) {
    planFeatures[plan] = rawPlans ? cleanSwitches(rawPlans[plan]) : { ...DEFAULT_PLAN_FEATURES[plan] }
  }
  const rawMax = (data?.plan_max_users ?? null) as Record<string, unknown> | null
  const planMaxUsers: Record<string, number> = { ...DEFAULT_PLAN_MAX_USERS }
  if (rawMax) {
    for (const plan of Object.keys(DEFAULT_PLAN_MAX_USERS)) {
      const n = Number(rawMax[plan])
      if (Number.isInteger(n) && n >= 1) planMaxUsers[plan] = n
    }
  }
  return { planFeatures, planMaxUsers }
}

/** Off features for one account. Before migration 094: none. */
export async function loadDisabledFeatures(db: SupabaseClient, accountId: string): Promise<FeatureKey[]> {
  // Never let a failed check stop the CRM: on any error, nothing is off.
  try {
    const { data, error } = await db.rpc('account_disabled_features', { p_account: accountId })
    if (error || !Array.isArray(data)) return []
    return (data as unknown[]).filter(isFeatureKey)
  } catch {
    return []
  }
}

export async function isFeatureEnabled(db: SupabaseClient, accountId: string, key: FeatureKey): Promise<boolean> {
  return !(await loadDisabledFeatures(db, accountId)).includes(key)
}
