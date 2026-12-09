// ============================================================
// /api/email/campaigns/[id]/process (migration 082)
//   POST  (agent+) sends the next batches of a campaign that is
//         sending. The campaign page calls this while it is open so a
//         campaign finishes without waiting for the cron job; it does
//         nothing when another sender holds the campaign.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound } from '@/lib/email/campaign-http'
import { processCampaign, uuidOrNull } from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export const maxDuration = 60

type Ctx = { params: Promise<{ id: string }> }

export async function POST(_request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const db = supabaseAdmin()
    const { data } = await db.from('email_campaigns').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) return notFound()
    const result = await processCampaign(db, id, 35_000)
    return NextResponse.json(result)
  })
}
