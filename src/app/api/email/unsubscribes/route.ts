// ============================================================
// /api/email/unsubscribes (migration 082)
//   GET     ?q=  addresses that won't get marketing email (any member)
//   POST    { email }  add one by hand, e.g. someone asked by phone (agent+)
//   DELETE  { email }  take one off again, only when the person asked
//           to get emails again (admin+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, readJson } from '@/lib/email/campaign-http'
import { CampaignError, unsubscribe } from '@/lib/email/campaigns'
import { extractEmail } from '@/lib/email/mailbox'
import { isValidEmail } from '@/lib/email/resend'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET(request: Request) {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const search = (new URL(request.url).searchParams.get('q') ?? '').trim().slice(0, 100).replace(/[%_,()]/g, '')
    let q = supabaseAdmin()
      .from('email_unsubscribes')
      .select('email, source, created_at, campaign:email_campaigns(id, name, subject)', { count: 'exact' })
      .eq('account_id', accountId)
    if (search) q = q.ilike('email', `%${search}%`)
    const { data, count, error } = await q.order('created_at', { ascending: false }).limit(500)
    if (error) throw error
    return NextResponse.json({ unsubscribes: data ?? [], total: count ?? 0 })
  })
}

function emailFrom(body: Record<string, unknown>): string {
  const email = extractEmail(typeof body.email === 'string' ? body.email : '')
  if (!email || !isValidEmail(email)) throw new CampaignError('Enter a valid email address.')
  return email
}

export async function POST(request: Request) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const email = emailFrom(await readJson(request))
    await unsubscribe(supabaseAdmin(), { account_id: accountId, email, campaign_id: null }, 'manual')
    return NextResponse.json({ ok: true })
  })
}

export async function DELETE(request: Request) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('admin')
    const email = emailFrom(await readJson(request))
    const { error } = await supabaseAdmin().from('email_unsubscribes').delete().eq('account_id', accountId).eq('email', email)
    if (error) throw error
    return NextResponse.json({ ok: true })
  })
}
