// ============================================================
// /api/journeys/[id]/test
//   POST { step, to } sends one message of a campaign, as it is on the
//   screen, to one email address or saved WhatsApp number   (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { notFound, readJson } from '@/lib/email/campaign-http'
import { uuidOrNull } from '@/lib/email/campaigns'
import { journeyRoute } from '@/lib/journeys/http'
import { loadJourney } from '@/lib/journeys/journeys'
import { parseSteps } from '@/lib/journeys/plan'
import { sendStepTest } from '@/lib/journeys/test-send'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const maxDuration = 30

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyRoute(async () => {
    const { accountId, userId, account } = await requireRole('agent')
    const limit = checkRateLimit(`email:${userId}`, RATE_LIMITS.email)
    if (!limit.success) return rateLimitResponse(limit)
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const body = await readJson(request)
    const db = supabaseAdmin()
    await loadJourney(db, accountId, id)

    const { data: profile } = await db.from('profiles').select('full_name').eq('user_id', userId).maybeSingle()
    await sendStepTest(db, {
      accountId,
      userId,
      step: parseSteps([body.step])[0],
      to: typeof body.to === 'string' ? body.to : '',
      sample: { name: (profile as { full_name?: string } | null)?.full_name ?? '', company: account.name },
    })
    return NextResponse.json({ ok: true })
  })
}
