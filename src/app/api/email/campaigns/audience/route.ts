// ============================================================
// /api/email/campaigns/audience (migration 082)
//   POST { audience }  how many people it reaches right now, and how
//   many of them unsubscribed (any member). Also returns the tags,
//   mailing lists and companies to pick from.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { campaignRoute, readJson } from '@/lib/email/campaign-http'
import { audienceSummary, parseAudience } from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export const maxDuration = 30

export async function POST(request: Request) {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const body = await readJson(request)
    const db = supabaseAdmin()
    const audience = parseAudience(body.audience)
    const [summary, tags, lists, companies] = await Promise.all([
      audienceSummary(db, accountId, audience),
      db.from('tags').select('id, name, color').eq('account_id', accountId).order('name'),
      db.from('email_lists').select('id, name').eq('account_id', accountId).order('name'),
      db.from('companies').select('id, name').eq('account_id', accountId).order('name').limit(1000),
    ])
    return NextResponse.json({ ...summary, tags: tags.data ?? [], lists: lists.data ?? [], companies: companies.data ?? [] })
  })
}
