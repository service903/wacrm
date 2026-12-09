// ============================================================
// /api/email/campaigns/[id]/send (migration 082)
//   POST { scheduled_at? }  (agent+)
//   Without a future scheduled_at the campaign starts now: recipients
//   are fixed and the first batches go out within this request; the
//   campaign page and the cron job send the rest.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import { CAMPAIGN_COLUMNS, processCampaign, sendOrSchedule, uuidOrNull } from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 60

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`email-campaign:${userId}`, RATE_LIMITS.email)
    if (!limit.success) return rateLimitResponse(limit)
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const body = await readJson(request)
    const scheduledAt = typeof body.scheduled_at === 'string' && body.scheduled_at ? body.scheduled_at : null

    const db = supabaseAdmin()
    let campaign = await sendOrSchedule(db, { accountId, userId, campaignId: id, scheduledAt })
    if (campaign.status === 'sending') {
      await processCampaign(db, id, 35_000)
      const { data } = await db.from('email_campaigns').select(CAMPAIGN_COLUMNS).eq('id', id).single()
      if (data) campaign = data as typeof campaign
    }
    return NextResponse.json({ campaign })
  })
}
