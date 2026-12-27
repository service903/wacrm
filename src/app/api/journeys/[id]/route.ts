// ============================================================
// /api/journeys/[id]
//   GET     the campaign, its messages, people and sends  (any member)
//   PATCH   { name?, audience?, stop_on_reply?, auto_join?, send_hour?,
//             steps? } while a draft; only auto_join once started
//                                                         (agent+)
//   POST    { action: 'start' | 'stop' }                  (agent+)
//   DELETE  unless it is running                          (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { notFound, readJson } from '@/lib/email/campaign-http'
import { loadResults } from '@/lib/journeys/events'
import { journeyRoute } from '@/lib/journeys/http'
import { JourneyError, loadJourney, loadSteps, startJourney, stopJourney } from '@/lib/journeys/journeys'
import { parseAudience, parseSendHour, parseSteps } from '@/lib/journeys/plan'
import { fetchAllPages } from '@/lib/supabase/paged-query'
import { createClient } from '@/lib/supabase/server'

type Params = { params: Promise<{ id: string }> }

const UUID_RE = /^[0-9a-f-]{36}$/i

export async function GET(_request: Request, { params }: Params) {
  return journeyRoute(async () => {
    const { id } = await params
    if (!UUID_RE.test(id)) return notFound()
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const campaign = await loadJourney(db, accountId, id)
    const [steps, people, results] = await Promise.all([
      loadSteps(db, id),
      fetchAllPages<{ status: string }>((from, to) =>
        db.from('marketing_campaign_people').select('status').eq('campaign_id', id).order('id').range(from, to),
      ),
      loadResults(db, accountId, id),
    ])
    return NextResponse.json({
      campaign,
      steps,
      results,
      people: {
        total: people.length,
        active: people.filter((p) => p.status === 'active').length,
        completed: people.filter((p) => p.status === 'completed').length,
        stopped: people.filter((p) => p.status === 'stopped').length,
      },
    })
  })
}

export async function PATCH(request: Request, { params }: Params) {
  return journeyRoute(async () => {
    const { id } = await params
    if (!UUID_RE.test(id)) return notFound()
    const { accountId } = await requireRole('agent')
    const body = await readJson(request)
    const db = supabaseAdmin()
    const campaign = await loadJourney(db, accountId, id)
    if (typeof body.auto_join === 'boolean' && (campaign.status === 'running' || campaign.status === 'stopped')) {
      if (Object.keys(body).length > 1) throw new JourneyError('A campaign that has started cannot be changed.', 409)
      const { error } = await db
        .from('marketing_campaigns')
        .update({ auto_join: body.auto_join })
        .eq('id', id)
        .eq('account_id', accountId)
      if (error) throw error
      return NextResponse.json({ ok: true })
    }
    if (campaign.status !== 'draft') throw new JourneyError('A campaign that has started cannot be changed.', 409)

    const values: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (typeof body.name === 'string') values.name = body.name.trim().slice(0, 150)
    if (body.audience !== undefined) values.audience = parseAudience(body.audience)
    if (typeof body.stop_on_reply === 'boolean') values.stop_on_reply = body.stop_on_reply
    if (typeof body.auto_join === 'boolean') values.auto_join = body.auto_join
    if (body.send_hour !== undefined) values.send_hour = parseSendHour(body.send_hour)
    const { error } = await db.from('marketing_campaigns').update(values).eq('id', id).eq('status', 'draft')
    if (error) throw error

    if (body.steps !== undefined) {
      const steps = parseSteps(body.steps)
      // Written over by position first, then the extra ones removed, so
      // a failed save never leaves the campaign without messages.
      if (steps.length) {
        const { error: saveError } = await db.from('marketing_campaign_steps').upsert(
          steps.map((s, i) => ({ ...s, account_id: accountId, campaign_id: id, position: i + 1 })),
          { onConflict: 'campaign_id,position' },
        )
        if (saveError) throw saveError
      }
      const { error: trimError } = await db
        .from('marketing_campaign_steps')
        .delete()
        .eq('campaign_id', id)
        .gt('position', steps.length)
      if (trimError) throw trimError
    }
    return NextResponse.json({ ok: true })
  })
}

export async function POST(request: Request, { params }: Params) {
  return journeyRoute(async () => {
    const { id } = await params
    if (!UUID_RE.test(id)) return notFound()
    const { accountId } = await requireRole('agent')
    const { action } = await readJson(request)
    const db = supabaseAdmin()
    const campaign = await loadJourney(db, accountId, id)
    if (action === 'start') await startJourney(db, await createClient(), campaign)
    else if (action === 'stop') await stopJourney(db, campaign)
    else throw new JourneyError('Unknown action.')
    return NextResponse.json({ ok: true })
  })
}

export async function DELETE(_request: Request, { params }: Params) {
  return journeyRoute(async () => {
    const { id } = await params
    if (!UUID_RE.test(id)) return notFound()
    const { accountId } = await requireRole('agent')
    const db = supabaseAdmin()
    const campaign = await loadJourney(db, accountId, id)
    if (campaign.status === 'running') throw new JourneyError('Stop the campaign first.', 409)
    const { error } = await db.from('marketing_campaigns').delete().eq('id', id).eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ ok: true })
  })
}
