// ============================================================
// /api/email/campaigns/[id] (migration 082)
//   GET     the campaign, the sender shown in the preview, its
//           recipients (?status=sent|failed|skipped|pending|opened|
//           clicked|not_opened|bounced, 200 at a time from ?offset=),
//           clicks per link and unsubscribes it caused  (any member)
//   PATCH   edit a draft or scheduled campaign, or a series
//           step (migration 112)                         (agent+)
//   DELETE  any campaign that isn't sending right now; series
//           steps are removed from their series instead  (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import {
  CAMPAIGN_COLUMNS,
  CampaignError,
  loadSender,
  parseCampaignInput,
  siteBaseUrl,
  uuidOrNull,
} from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }
const PAGE = 200
const RECIPIENT_STATUSES = ['pending', 'sent', 'failed', 'skipped']
const TRACKING_FILTERS = ['opened', 'clicked', 'not_opened', 'bounced']

export async function GET(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const db = supabaseAdmin()
    const { data: campaign } = await db
      .from('email_campaigns')
      .select(CAMPAIGN_COLUMNS)
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!campaign) return notFound()

    const url = new URL(request.url)
    const status = url.searchParams.get('status') ?? ''
    const offset = Math.max(0, Math.min(1_000_000, Number(url.searchParams.get('offset') ?? 0) || 0))
    let q = db
      .from('email_campaign_recipients')
      .select('id, email, name, contact_id, status, error, sent_at, delivered_at, opened_at, open_count, clicked_at, click_count, bounced_at, bounce_reason, complained_at', { count: 'exact' })
      .eq('campaign_id', id)
      .eq('account_id', accountId)
    if (RECIPIENT_STATUSES.includes(status)) q = q.eq('status', status)
    if (TRACKING_FILTERS.includes(status)) {
      if (status === 'opened') q = q.not('opened_at', 'is', null)
      if (status === 'clicked') q = q.not('clicked_at', 'is', null)
      if (status === 'bounced') q = q.not('bounced_at', 'is', null)
      if (status === 'not_opened') q = q.eq('status', 'sent').is('opened_at', null).is('bounced_at', null)
    }
    const [{ data: recipients, count }, links, unsubscribed] = await Promise.all([
      q.order('created_at').order('id').range(offset, offset + PAGE - 1),
      db.rpc('email_campaign_link_stats', { p_campaign_id: id }),
      db
        .from('email_unsubscribes')
        .select('email', { count: 'exact', head: true })
        .eq('account_id', accountId)
        .eq('campaign_id', id)
        .in('source', ['link', 'one_click']),
    ])

    let sender: { name: string; address: string | null; fromName: string; fromAddress: string } | null = null
    let setupProblem: string | null = null
    try {
      const s = await loadSender(db, accountId)
      sender = { name: s.name, address: s.address ?? null, fromName: s.fromName, fromAddress: s.fromAddress }
    } catch (err) {
      setupProblem = err instanceof Error ? err.message : 'Email is not set up.'
    }
    if (!setupProblem && !siteBaseUrl()) setupProblem = 'Set NEXT_PUBLIC_SITE_URL so emails can carry an unsubscribe link.'

    return NextResponse.json({
      campaign,
      sender,
      setup_problem: setupProblem,
      recipients: recipients ?? [],
      recipients_total: count ?? 0,
      links: links.data ?? [],
      unsubscribed_count: unsubscribed.count ?? 0,
    })
  })
}

export async function PATCH(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const input = parseCampaignInput(await readJson(request))
    if (Object.keys(input).length === 0) throw new CampaignError('Nothing to change.')

    const { data, error } = await supabaseAdmin()
      .from('email_campaigns')
      .update({ ...input, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('account_id', accountId)
      .in('status', ['draft', 'scheduled', 'series'])
      .select(CAMPAIGN_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) throw new CampaignError('A campaign that has been sent can no longer be changed. Duplicate it instead.', 409)
    return NextResponse.json({ campaign: data })
  })
}

export async function DELETE(_request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const { data, error } = await supabaseAdmin()
      .from('email_campaigns')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .not('status', 'in', '(sending,series)')
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!data) throw new CampaignError('Stop the campaign before deleting it. An email in a series is removed from the series page.', 409)
    return NextResponse.json({ ok: true })
  })
}
