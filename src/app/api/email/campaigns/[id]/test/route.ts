// ============================================================
// /api/email/campaigns/[id]/test (migration 082)
//   POST { emails: string | string[] }  (agent+)
//   Sends the campaign as it is now to up to 5 addresses, subject
//   marked [Test], personal fields filled with the sender's own name.
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import {
  CAMPAIGN_COLUMNS,
  CampaignError,
  MAX_TEST_RECIPIENTS,
  sendTestEmail,
  uuidOrNull,
  type CampaignRow,
} from '@/lib/email/campaigns'
import { splitAddresses } from '@/lib/email/mailbox'
import { isValidEmail } from '@/lib/email/resend'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 30

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { supabase, accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`email:${userId}`, RATE_LIMITS.email)
    if (!limit.success) return rateLimitResponse(limit)
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()

    const body = await readJson(request)
    const to = splitAddresses(body.emails as string | string[]).filter(isValidEmail)
    if (to.length === 0) throw new CampaignError('Enter an email address to send the test to.')
    if (to.length > MAX_TEST_RECIPIENTS) throw new CampaignError(`Send a test to at most ${MAX_TEST_RECIPIENTS} addresses.`)

    const db = supabaseAdmin()
    const { data } = await db.from('email_campaigns').select(CAMPAIGN_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) return notFound()
    const campaign = data as CampaignRow
    if (!campaign.body.trim()) throw new CampaignError('Write the email first.')

    const { data: auth } = await supabase.auth.getUser()
    const { data: profile } = await db.from('profiles').select('full_name').eq('user_id', userId).maybeSingle()
    const sample = {
      name: (profile as { full_name?: string } | null)?.full_name || 'Test Person',
      email: auth.user?.email ?? to[0],
    }
    await sendTestEmail(db, { accountId, campaign, to, sample })
    return NextResponse.json({ ok: true, sent_to: to })
  })
}
