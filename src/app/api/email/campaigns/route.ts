// ============================================================
// /api/email/campaigns (migration 082)
//   GET   ?status=  campaigns, newest first, plus counts per status
//                   (any member)
//   POST  { name?, subject?, ... } a new draft, or
//         { duplicate_of } a draft copy of another campaign (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, readJson } from '@/lib/email/campaign-http'
import {
  CAMPAIGN_COLUMNS,
  CAMPAIGN_STATUSES,
  CampaignError,
  parseCampaignInput,
  uuidOrNull,
  type CampaignStatus,
} from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const LIST_COLUMNS =
  'id, name, subject, status, scheduled_at, started_at, finished_at, total_count, sent_count, failed_count, skipped_count, opened_count, clicked_count, created_at, updated_at'

export async function GET(request: Request) {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const status = new URL(request.url).searchParams.get('status') ?? ''
    const db = supabaseAdmin()

    // Series steps (migration 112) live on their series, not in this list.
    let query = db.from('email_campaigns').select(LIST_COLUMNS).eq('account_id', accountId).neq('status', 'series')
    if ((CAMPAIGN_STATUSES as readonly string[]).includes(status)) query = query.eq('status', status as CampaignStatus)
    const { data, error } = await query.order('created_at', { ascending: false }).limit(300)
    if (error) throw error

    const { data: all } = await db
      .from('email_campaigns')
      .select('status')
      .eq('account_id', accountId)
      .neq('status', 'series')
      .limit(5000)
    const counts: Record<string, number> = {}
    for (const row of (all as { status: string }[] | null) ?? []) counts[row.status] = (counts[row.status] ?? 0) + 1

    return NextResponse.json({ campaigns: data ?? [], counts })
  })
}

const STARTER_BODY = `# Hello {first_name|there},

Write your message here. Leave an empty line between paragraphs.

[button: Visit our website](https://example.com)

Thank you,
The team`

export async function POST(request: Request) {
  return campaignRoute(async () => {
    const { accountId, userId } = await requireRole('agent')
    const body = await readJson(request)
    const db = supabaseAdmin()

    let fields: Record<string, unknown>
    const sourceId = uuidOrNull(body.duplicate_of)
    if (body.duplicate_of !== undefined) {
      if (!sourceId) throw new CampaignError('Campaign not found.', 404)
      const { data: src } = await db
        .from('email_campaigns')
        .select('name, subject, preview_text, body, body_format, accent_color, audience')
        .eq('id', sourceId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (!src) throw new CampaignError('Campaign not found.', 404)
      const s = src as Record<string, unknown>
      fields = { ...s, name: `${String(s.name || s.subject || 'Campaign')} (copy)`.slice(0, 150) }
    } else {
      const input = parseCampaignInput(body)
      fields = { body: STARTER_BODY, ...input }
    }

    const { data, error } = await db
      .from('email_campaigns')
      .insert({ ...fields, account_id: accountId, created_by: userId, status: 'draft' })
      .select(CAMPAIGN_COLUMNS)
      .single()
    if (error || !data) throw error ?? new Error('campaign insert failed')
    return NextResponse.json({ campaign: data }, { status: 201 })
  })
}
