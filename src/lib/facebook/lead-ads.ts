// ============================================================
// Facebook Lead Ads (instant forms) -> CRM contacts.
//
// Connect: the customer logs in with Facebook (JS SDK, Legalright CRM
// app) and grants page + leads permissions. The server swaps the short
// token for a long-lived one, reads the pages they manage (each comes
// with a page token that does not expire), subscribes every page to
// the app's "leadgen" webhook and stores the page tokens encrypted.
// Each new lead: Meta posts { object: "page", field: "leadgen" } to our
// webhook with a leadgen_id; we read the lead with the page token and
// create or update the contact.
// ============================================================

import { META_API_BASE, throwMetaError } from '@/lib/whatsapp/meta-api'

/** Permissions the login asks for. */
export const LEAD_ADS_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_metadata',
  'pages_manage_ads',
  'leads_retrieval',
  'ads_management',
  'business_management',
]

export const FACEBOOK_LEAD_TAG = 'Facebook lead'

async function graphGet<T>(path: string, token: string): Promise<T> {
  const sep = path.includes('?') ? '&' : '?'
  const res = await fetch(`${META_API_BASE}/${path}${sep}access_token=${encodeURIComponent(token)}`)
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  return (await res.json()) as T
}

/** Short-lived user token (from FB.login) -> long-lived (about 60 days). */
export async function exchangeForLongLivedUserToken(args: {
  appId: string
  appSecret: string
  userToken: string
}): Promise<string> {
  const url =
    `${META_API_BASE}/oauth/access_token?grant_type=fb_exchange_token` +
    `&client_id=${encodeURIComponent(args.appId)}` +
    `&client_secret=${encodeURIComponent(args.appSecret)}` +
    `&fb_exchange_token=${encodeURIComponent(args.userToken)}`
  const res = await fetch(url)
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  const data = (await res.json()) as { access_token?: string }
  if (!data.access_token) throw new Error('Facebook did not return a token.')
  return data.access_token
}

/** Business Login can hand back a code instead of a token. */
export async function exchangeLoginCode(args: {
  appId: string
  appSecret: string
  code: string
}): Promise<string> {
  const url =
    `${META_API_BASE}/oauth/access_token?client_id=${encodeURIComponent(args.appId)}` +
    `&client_secret=${encodeURIComponent(args.appSecret)}` +
    `&code=${encodeURIComponent(args.code)}`
  const res = await fetch(url)
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  const data = (await res.json()) as { access_token?: string }
  if (!data.access_token) throw new Error('Facebook did not return a token.')
  return data.access_token
}

export interface ManagedPage {
  id: string
  name: string
  accessToken: string
}

/** Pages the user manages, each with its page token. Follows paging. */
export async function listManagedPages(userToken: string): Promise<ManagedPage[]> {
  const out: ManagedPage[] = []
  type Page = {
    data?: Array<{ id?: string; name?: string; access_token?: string }>
    paging?: { next?: string }
  }
  let data: Page = await graphGet<Page>('me/accounts?fields=id,name,access_token&limit=100', userToken)
  for (let guard = 0; guard < 10; guard++) {
    for (const p of data.data ?? []) {
      if (p.id && p.access_token) out.push({ id: p.id, name: p.name ?? p.id, accessToken: p.access_token })
    }
    const next = data.paging?.next
    // Only follow Meta's own paging links (they already carry the token).
    if (!next || !next.startsWith('https://graph.facebook.com/')) break
    const res = await fetch(next)
    if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
    data = (await res.json()) as Page
  }
  return out
}

export async function subscribePageToLeads(args: { pageId: string; pageToken: string }): Promise<void> {
  const res = await fetch(
    `${META_API_BASE}/${encodeURIComponent(args.pageId)}/subscribed_apps?subscribed_fields=leadgen`,
    { method: 'POST', headers: { Authorization: `Bearer ${args.pageToken}` } },
  )
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
}

export async function unsubscribePage(args: { pageId: string; pageToken: string }): Promise<void> {
  const res = await fetch(`${META_API_BASE}/${encodeURIComponent(args.pageId)}/subscribed_apps`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${args.pageToken}` },
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
}

export interface LeadFieldValue {
  name: string
  label: string
  value: string
}

export interface FetchedLead {
  id: string
  createdTime: string | null
  adId: string | null
  formId: string | null
  fields: LeadFieldValue[]
}

export async function fetchLead(args: { leadgenId: string; pageToken: string }): Promise<FetchedLead> {
  const data = await graphGet<{
    id?: string
    created_time?: string
    ad_id?: string
    form_id?: string
    field_data?: Array<{ name?: string; values?: unknown[] }>
  }>(`${encodeURIComponent(args.leadgenId)}?fields=id,created_time,ad_id,form_id,field_data`, args.pageToken)
  return {
    id: data.id ?? args.leadgenId,
    createdTime: data.created_time ?? null,
    adId: data.ad_id ?? null,
    formId: data.form_id ?? null,
    fields: parseFieldData(data.field_data),
  }
}

export async function fetchFormName(args: { formId: string; pageToken: string }): Promise<string | null> {
  try {
    const data = await graphGet<{ name?: string }>(`${encodeURIComponent(args.formId)}?fields=name`, args.pageToken)
    return typeof data.name === 'string' && data.name.trim() ? data.name.trim() : null
  } catch {
    return null
  }
}

/** "full_name" -> "Full name", "what_is_your_budget?" -> "What is your budget?" */
export function humanizeLeadField(name: string): string {
  const t = name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
  return t ? t[0].toUpperCase() + t.slice(1) : name
}

export function parseFieldData(raw: unknown): LeadFieldValue[] {
  if (!Array.isArray(raw)) return []
  const out: LeadFieldValue[] = []
  for (const f of raw.slice(0, 50)) {
    if (!f || typeof f !== 'object') continue
    const name = (f as { name?: unknown }).name
    const values = (f as { values?: unknown }).values
    if (typeof name !== 'string' || !name.trim()) continue
    const value = (Array.isArray(values) ? values : [])
      .filter((v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
      .map(String)
      .join(', ')
      .slice(0, 1000)
    out.push({ name: name.slice(0, 200), label: humanizeLeadField(name.slice(0, 200)), value })
  }
  return out
}

/** Name, phone and email out of a lead's answers (Meta's standard keys first). */
export function leadContactDetails(fields: LeadFieldValue[]): {
  name: string | null
  phone: string | null
  email: string | null
} {
  const by = (pred: (n: string) => boolean) =>
    fields.find((f) => pred(f.name.toLowerCase()) && f.value.trim())?.value.trim() ?? null
  const first = by((n) => n === 'first_name')
  const last = by((n) => n === 'last_name')
  const name =
    by((n) => n === 'full_name') ?? ([first, last].filter(Boolean).join(' ') || null) ?? by((n) => n.includes('name'))
  const phone = by((n) => n === 'phone_number') ?? by((n) => n.includes('phone') || n.includes('whatsapp') || n.includes('mobile'))
  const email = by((n) => n === 'email') ?? by((n) => n.includes('email'))
  return { name: name?.slice(0, 200) ?? null, phone: phone?.slice(0, 40) ?? null, email: email?.slice(0, 200) ?? null }
}

export interface LeadgenEvent {
  leadgenId: string
  pageId: string
  formId: string | null
  adId: string | null
}

/** Leads in a `{ object: "page" }` webhook body. Never throws. */
export function parseLeadgenWebhook(body: unknown): LeadgenEvent[] {
  if (!body || typeof body !== 'object') return []
  const b = body as { object?: unknown; entry?: unknown }
  if (b.object !== 'page' || !Array.isArray(b.entry)) return []
  const out: LeadgenEvent[] = []
  for (const entry of b.entry) {
    const changes = (entry as { changes?: unknown })?.changes
    if (!Array.isArray(changes)) continue
    for (const ch of changes) {
      if (!ch || (ch as { field?: unknown }).field !== 'leadgen') continue
      const v = ((ch as { value?: unknown }).value ?? {}) as Record<string, unknown>
      const id = (x: unknown) => (typeof x === 'string' || typeof x === 'number' ? String(x) : null)
      const leadgenId = id(v.leadgen_id)
      const pageId = id(v.page_id)
      if (!leadgenId || !pageId || !/^\d{1,40}$/.test(leadgenId) || !/^\d{1,40}$/.test(pageId)) continue
      out.push({ leadgenId, pageId, formId: id(v.form_id), adId: id(v.ad_id) })
    }
  }
  return out
}
