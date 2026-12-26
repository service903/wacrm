import { NextResponse } from 'next/server'

import { NotPlatformAdminError, requirePlatformAdmin } from '@/lib/auth/platform'
import { supabaseServiceRole } from '@/lib/supabase/admin'

export interface FeedbackRow {
  id: string
  accountName: string
  ownerName: string | null
  rating: number
  ease: string
  liked: string | null
  improve: string | null
  wouldPay: string
  canQuote: boolean
  submittedAt: string
}

/** GET /api/platform/feedback - answers from customers (operator only). */
export async function GET() {
  try {
    await requirePlatformAdmin()
    const db = supabaseServiceRole()
    const { data, error } = await db
      .from('app_feedback')
      .select('*')
      .not('submitted_at', 'is', null)
      .order('submitted_at', { ascending: false })
      .limit(200)
    if (error) throw new Error(error.message)
    const rows = data ?? []
    const [accounts, profiles] = rows.length
      ? await Promise.all([
          db.from('accounts').select('id, name').in('id', rows.map((r) => r.account_id)),
          db.from('profiles').select('user_id, full_name').in('user_id', rows.map((r) => r.user_id)),
        ])
      : [{ data: [] }, { data: [] }]
    const answers: FeedbackRow[] = rows.map((r) => ({
      id: r.id,
      accountName: accounts.data?.find((a) => a.id === r.account_id)?.name ?? 'Unknown',
      ownerName: profiles.data?.find((p) => p.user_id === r.user_id)?.full_name ?? null,
      rating: r.rating,
      ease: r.ease,
      liked: r.liked,
      improve: r.improve,
      wouldPay: r.would_pay,
      canQuote: r.can_quote,
      submittedAt: r.submitted_at,
    }))
    return NextResponse.json({ answers })
  } catch (err) {
    if (err instanceof NotPlatformAdminError) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    console.error('[platform/feedback] load failed:', err)
    return NextResponse.json({ error: 'Could not load the feedback.' }, { status: 500 })
  }
}
