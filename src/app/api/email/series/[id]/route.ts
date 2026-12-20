// ============================================================
// /api/email/series/[id] (migration 112)
//   GET     the series, its list, its emails with results, how many
//           people wait for each email, and what still stops it from
//           being switched on                              (any member)
//   PATCH   { name?, list_id?, send_days?, send_hour?, time_zone?,
//             include_existing?, status?: 'active' | 'paused' }
//                                                           (agent+)
//   DELETE  the series and its emails (their results go too) (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import { CampaignError, loadSender, siteBaseUrl, uuidOrNull } from '@/lib/email/campaigns'
import {
  SERIES_COLUMNS,
  activationProblem,
  loadSeries,
  nextWindowTime,
  parseSeriesInput,
  rescheduleSeries,
  syncEnrollments,
  waitingPerStep,
  windowOf,
  type EnrollmentStatus,
  type SeriesRow,
} from '@/lib/email/series'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { fetchAllPages } from '@/lib/supabase/paged-query'

type Ctx = { params: Promise<{ id: string }> }

const STEP_LIST_COLUMNS =
  'id, name, subject, preview_text, body, series_position, series_delay_days, sent_count, failed_count, delivered_count, opened_count, clicked_count, bounced_count, complained_count, updated_at'

export async function GET(_request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const db = supabaseAdmin()
    let series = await loadSeries(db, accountId, id)

    // Pick up people who joined the list since the last run.
    if (series.status === 'active') {
      await syncEnrollments(db, { ...series, account_id: accountId }).catch((err) => console.error('[series] sync failed:', err))
      series = await loadSeries(db, accountId, id)
    }

    const [stepsRes, people, list] = await Promise.all([
      db
        .from('email_campaigns')
        .select(STEP_LIST_COLUMNS)
        .eq('series_id', id)
        .eq('status', 'series')
        .order('series_position')
        .order('created_at'),
      fetchAllPages<{ status: EnrollmentStatus; steps_sent: number }>((from, to) =>
        db.from('email_series_enrollments').select('status, steps_sent').eq('series_id', id).order('id').range(from, to),
      ),
      series.list_id
        ? db.from('email_lists').select('id, name').eq('id', series.list_id).maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    if (stepsRes.error) throw stepsRes.error
    const rawSteps = (stepsRes.data as (Record<string, unknown> & { id: string; subject: string; body: string })[] | null) ?? []
    const steps = rawSteps.map(({ body, ...rest }) => ({ ...rest, ready: Boolean(rest.subject.trim() && body.trim()) }))
    const waiting = waitingPerStep(steps, people)
    const counts = { active: 0, completed: 0, stopped: 0 }
    for (const p of people) counts[p.status] += 1

    let memberCount = 0
    if (list.data) {
      const { count } = await db.from('email_list_members').select('id', { count: 'exact', head: true }).eq('list_id', series.list_id as string)
      memberCount = count ?? 0
    }

    let setupProblem: string | null = null
    try {
      await loadSender(db, accountId)
    } catch (err) {
      setupProblem = err instanceof Error ? err.message : 'Email is not set up.'
    }
    if (!setupProblem && !siteBaseUrl()) setupProblem = 'Set NEXT_PUBLIC_SITE_URL so emails can carry an unsubscribe link.'

    return NextResponse.json({
      series,
      list: list.data ? { ...(list.data as { id: string; name: string }), member_count: memberCount } : null,
      steps: steps.map((s) => ({ ...s, waiting: waiting[s.id] ?? 0 })),
      people: counts,
      activation_problem: activationProblem(series, rawSteps),
      setup_problem: setupProblem,
      next_window: nextWindowTime(new Date(), windowOf(series)).toISOString(),
    })
  })
}

export async function PATCH(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const body = await readJson(request)
    const input = parseSeriesInput(body)
    const status = body.status === 'active' || body.status === 'paused' ? body.status : undefined
    if (body.status !== undefined && !status) throw new CampaignError('Unknown status.')
    if (Object.keys(input).length === 0 && !status) throw new CampaignError('Nothing to change.')

    const db = supabaseAdmin()
    const current = await loadSeries(db, accountId, id)
    if (input.list_id) {
      const { data: l } = await db.from('email_lists').select('id').eq('id', input.list_id).eq('account_id', accountId).maybeSingle()
      if (!l) throw new CampaignError('Mailing list not found.', 404)
    }

    const now = new Date().toISOString()
    const patch: Record<string, unknown> = { ...input, updated_at: now }
    const next = { ...current, ...input } as SeriesRow

    if (status === 'active') {
      const { data: steps } = await db.from('email_campaigns').select('subject, body').eq('series_id', id).eq('status', 'series')
      const problem = activationProblem(next, (steps as { subject: string; body: string }[] | null) ?? [])
      if (problem) throw new CampaignError(problem)
      if (!siteBaseUrl()) throw new CampaignError('Set NEXT_PUBLIC_SITE_URL so emails can carry an unsubscribe link.', 503)
      await loadSender(db, accountId)
      patch.status = 'active'
      patch.error = null
      if (!current.started_at) {
        patch.started_at = now
        patch.synced_at = null
      }
    } else if (status === 'paused') {
      if (current.status !== 'active') throw new CampaignError('Only a series that is on can be paused.', 409)
      patch.status = 'paused'
    }

    // A different list, or now including people already on it: look at everyone again.
    if ((input.list_id !== undefined && input.list_id !== current.list_id) ||
        (input.include_existing !== undefined && input.include_existing !== current.include_existing)) {
      patch.synced_at = null
    }
    if (current.status !== 'draft' && input.list_id === null) {
      throw new CampaignError('A series that has started needs a mailing list. Pause it instead.')
    }

    const { data, error } = await db
      .from('email_series')
      .update(patch)
      .eq('id', id)
      .eq('account_id', accountId)
      .select(`${SERIES_COLUMNS}, account_id`)
      .maybeSingle()
    if (error) throw error
    if (!data) return notFound()
    const saved = data as SeriesRow & { account_id: string }

    const windowChanged =
      (input.send_days && input.send_days.join(',') !== current.send_days.join(',')) ||
      (input.send_hour !== undefined && input.send_hour !== current.send_hour) ||
      (input.time_zone !== undefined && input.time_zone !== current.time_zone)
    if (windowChanged) await rescheduleSeries(db, id)
    if (saved.status === 'active') await syncEnrollments(db, saved)

    const { account_id: _a, ...series } = saved
    void _a
    return NextResponse.json({ series })
  })
}

export async function DELETE(_request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const { data, error } = await supabaseAdmin()
      .from('email_series')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId)
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!data) return notFound()
    return NextResponse.json({ ok: true })
  })
}
