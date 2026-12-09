// /api/email/campaigns/[id]/stop (migration 082)
//   POST (agent+) stops a campaign that is sending; sent emails stay sent.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound } from '@/lib/email/campaign-http'
import { stopCampaign, uuidOrNull } from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }

export async function POST(_request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    return NextResponse.json({ campaign: await stopCampaign(supabaseAdmin(), accountId, id) })
  })
}
