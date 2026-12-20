// ============================================================
// /api/email/series (migration 112)
//   GET   series, newest first, with their list, number of emails and
//         how many people are on them                     (any member)
//   POST  { name, list_id?, campaign_ids? } a new series in draft; the
//         campaigns given are copied in as its emails, in that order
//                                                         (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, readJson } from '@/lib/email/campaign-http'
import { CampaignError } from '@/lib/email/campaigns'
import { SERIES_COLUMNS, parseSeriesInput } from '@/lib/email/series'
import { addStepsFromCampaigns, campaignIdList } from '@/lib/email/series-steps'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { fetchAllPages } from '@/lib/supabase/paged-query'

export async function GET() {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('email_series')
      .select(SERIES_COLUMNS)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw error
    const series = (data as { id: string; list_id: string | null }[] | null) ?? []
    if (series.length === 0) return NextResponse.json({ series: [] })

    const ids = series.map((s) => s.id)
    const listIds = [...new Set(series.map((s) => s.list_id).filter((x): x is string => Boolean(x)))]
    const [steps, lists, people] = await Promise.all([
      db.from('email_campaigns').select('series_id').in('series_id', ids).eq('status', 'series'),
      listIds.length ? db.from('email_lists').select('id, name').in('id', listIds) : Promise.resolve({ data: [] }),
      fetchAllPages<{ series_id: string; status: string }>((from, to) =>
        db.from('email_series_enrollments').select('series_id, status').in('series_id', ids).order('id').range(from, to),
      ),
    ])
    const stepCount: Record<string, number> = {}
    for (const r of (steps.data as { series_id: string }[] | null) ?? []) stepCount[r.series_id] = (stepCount[r.series_id] ?? 0) + 1
    const listName = new Map(((lists.data as { id: string; name: string }[] | null) ?? []).map((l) => [l.id, l.name]))
    const counts: Record<string, Record<string, number>> = {}
    for (const p of people) {
      const c = (counts[p.series_id] ??= { active: 0, completed: 0, stopped: 0 })
      c[p.status] = (c[p.status] ?? 0) + 1
    }

    return NextResponse.json({
      series: series.map((s) => ({
        ...s,
        list_name: s.list_id ? (listName.get(s.list_id) ?? null) : null,
        step_count: stepCount[s.id] ?? 0,
        people: counts[s.id] ?? { active: 0, completed: 0, stopped: 0 },
      })),
    })
  })
}

export async function POST(request: Request) {
  return campaignRoute(async () => {
    const { accountId, userId } = await requireRole('agent')
    const body = await readJson(request)
    const input = parseSeriesInput(body)
    const campaignIds = campaignIdList(body.campaign_ids)
    const db = supabaseAdmin()

    if (input.list_id) {
      const { data: list } = await db.from('email_lists').select('id').eq('id', input.list_id).eq('account_id', accountId).maybeSingle()
      if (!list) throw new CampaignError('Mailing list not found.', 404)
    }

    const { data, error } = await db
      .from('email_series')
      .insert({ ...input, name: input.name || 'New series', account_id: accountId, created_by: userId, status: 'draft' })
      .select(SERIES_COLUMNS)
      .single()
    if (error || !data) throw error ?? new Error('series insert failed')
    const series = data as { id: string }

    if (campaignIds.length) await addStepsFromCampaigns(db, { accountId, userId, seriesId: series.id, campaignIds })
    return NextResponse.json({ series: data }, { status: 201 })
  })
}
