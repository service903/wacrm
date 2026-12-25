// ============================================================
// /api/journeys (campaigns, migration 122)
//   GET   campaigns, newest first, with their number of messages and
//         people                                          (any member)
//   POST  { name, time_zone } a new draft                 (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/automations/admin-client'
import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { readJson } from '@/lib/email/campaign-http'
import { journeyRoute } from '@/lib/journeys/http'
import { JOURNEY_COLUMNS, type JourneyRow } from '@/lib/journeys/journeys'
import { parseTimeZone } from '@/lib/journeys/plan'
import { fetchAllPages } from '@/lib/supabase/paged-query'

export async function GET() {
  return journeyRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('marketing_campaigns')
      .select(JOURNEY_COLUMNS)
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw error
    const journeys = (data as JourneyRow[] | null) ?? []
    if (journeys.length === 0) return NextResponse.json({ campaigns: [] })

    const ids = journeys.map((j) => j.id)
    const [steps, people] = await Promise.all([
      fetchAllPages<{ campaign_id: string }>((from, to) =>
        db.from('marketing_campaign_steps').select('campaign_id').in('campaign_id', ids).order('id').range(from, to),
      ),
      fetchAllPages<{ campaign_id: string; status: string }>((from, to) =>
        db.from('marketing_campaign_people').select('campaign_id, status').in('campaign_id', ids).order('id').range(from, to),
      ),
    ])
    return NextResponse.json({
      campaigns: journeys.map((j) => {
        const mine = people.filter((p) => p.campaign_id === j.id)
        return {
          ...j,
          step_count: steps.filter((s) => s.campaign_id === j.id).length,
          total: mine.length,
          active: mine.filter((p) => p.status === 'active').length,
          completed: mine.filter((p) => p.status === 'completed').length,
        }
      }),
    })
  })
}

export async function POST(request: Request) {
  return journeyRoute(async () => {
    const { accountId, userId } = await requireRole('agent')
    const body = await readJson(request)
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 150) : ''
    const { data, error } = await supabaseAdmin()
      .from('marketing_campaigns')
      .insert({
        account_id: accountId,
        created_by: userId,
        stop_on_reply: true,
        name: name || 'New campaign',
        time_zone: parseTimeZone(body.time_zone),
      })
      .select(JOURNEY_COLUMNS)
      .single()
    if (error || !data) throw error ?? new Error('campaign insert failed')
    return NextResponse.json({ campaign: data }, { status: 201 })
  })
}
