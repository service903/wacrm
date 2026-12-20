// ============================================================
// /api/email/series/[id]/steps (migration 112)
//   POST { campaign_ids: [...] }  copies those campaigns in as emails,
//                                 after the last one, in that order
//        { blank: true }          a new, blank email at the end
//        delay_days?              wait before each new email (default 7;
//                                 the first email always goes on joining)
//                                                            (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import { CampaignError, uuidOrNull } from '@/lib/email/campaigns'
import { loadSeries, parseDelayDays } from '@/lib/email/series'
import { addBlankStep, addStepsFromCampaigns, campaignIdList } from '@/lib/email/series-steps'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId, userId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const body = await readJson(request)
    const db = supabaseAdmin()
    await loadSeries(db, accountId, id)
    const delayDays = body.delay_days === undefined ? undefined : parseDelayDays(body.delay_days)

    if (body.blank === true) {
      const stepId = await addBlankStep(db, { accountId, userId, seriesId: id, delayDays })
      return NextResponse.json({ step_ids: [stepId] }, { status: 201 })
    }
    const campaignIds = campaignIdList(body.campaign_ids)
    if (campaignIds.length === 0) throw new CampaignError('Pick at least one campaign to add.')
    const stepIds = await addStepsFromCampaigns(db, { accountId, userId, seriesId: id, campaignIds, delayDays })
    return NextResponse.json({ step_ids: stepIds }, { status: 201 })
  })
}
