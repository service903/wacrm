// ============================================================
// /api/email/lists (migration 082)
//   GET   mailing lists with how many addresses each holds (any member)
//   POST  { name }  a new, empty list (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, readJson } from '@/lib/email/campaign-http'
import { CampaignError } from '@/lib/email/campaigns'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const { data, error } = await db
      .from('email_lists')
      .select('id, name, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false })
    if (error) throw error
    const lists = (data as { id: string; name: string; created_at: string }[] | null) ?? []
    const counts = await Promise.all(
      lists.map((l) =>
        db.from('email_list_members').select('id', { count: 'exact', head: true }).eq('list_id', l.id),
      ),
    )
    return NextResponse.json({ lists: lists.map((l, i) => ({ ...l, member_count: counts[i].count ?? 0 })) })
  })
}

export async function POST(request: Request) {
  return campaignRoute(async () => {
    const { accountId, userId } = await requireRole('agent')
    const body = await readJson(request)
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name) throw new CampaignError('Give the list a name.')
    if (name.length > 100) throw new CampaignError('The name is too long (at most 100 characters).')
    const { data, error } = await supabaseAdmin()
      .from('email_lists')
      .insert({ account_id: accountId, name, created_by: userId })
      .select('id, name, created_at')
      .single()
    if (error || !data) throw error ?? new Error('list insert failed')
    return NextResponse.json({ list: { ...data, member_count: 0 } }, { status: 201 })
  })
}
