// ============================================================
// /api/email/series/[id]/people (migration 112)
//   GET   ?status=active|completed|stopped&offset=  people on the series,
//         100 at a time, newest first                       (any member)
//   POST  { enrollment_id, action: 'stop' | 'resume' }
//         stop: no more emails for this person; resume: carry on with
//         the emails they haven't had (nothing is sent twice) (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { campaignRoute, notFound, readJson } from '@/lib/email/campaign-http'
import { CampaignError, uuidOrNull } from '@/lib/email/campaigns'
import { ENROLLMENT_COLUMNS, loadSeries, rescheduleSeries, type EnrollmentRow } from '@/lib/email/series'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }
const PAGE = 100
const STATUSES = ['active', 'completed', 'stopped']

export async function GET(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await getCurrentAccount()
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const db = supabaseAdmin()
    await loadSeries(db, accountId, id)
    const url = new URL(request.url)
    const status = url.searchParams.get('status') ?? ''
    const offset = Math.max(0, Math.min(1_000_000, Number(url.searchParams.get('offset') ?? 0) || 0))
    let q = db
      .from('email_series_enrollments')
      .select('id, email, name, contact_id, status, joined_at, steps_sent, last_sent_at, next_send_at, stop_reason, error', { count: 'exact' })
      .eq('series_id', id)
      .eq('account_id', accountId)
    if (STATUSES.includes(status)) q = q.eq('status', status)
    const { data, count, error } = await q.order('created_at', { ascending: false }).order('id').range(offset, offset + PAGE - 1)
    if (error) throw error
    return NextResponse.json({ people: data ?? [], total: count ?? 0 })
  })
}

export async function POST(request: Request, { params }: Ctx) {
  return campaignRoute(async () => {
    const { accountId } = await requireRole('agent')
    const id = uuidOrNull((await params).id)
    if (!id) return notFound()
    const body = await readJson(request)
    const enrollmentId = uuidOrNull(body.enrollment_id)
    if (!enrollmentId) return notFound()
    const db = supabaseAdmin()
    await loadSeries(db, accountId, id)
    const { data } = await db
      .from('email_series_enrollments')
      .select(ENROLLMENT_COLUMNS)
      .eq('id', enrollmentId)
      .eq('series_id', id)
      .maybeSingle()
    if (!data) return notFound()
    const person = data as EnrollmentRow
    const now = new Date().toISOString()

    if (body.action === 'stop') {
      if (person.status !== 'active') throw new CampaignError('This person is not waiting for an email.', 409)
      await db
        .from('email_series_enrollments')
        .update({ status: 'stopped', stop_reason: 'manual', next_send_at: null, updated_at: now })
        .eq('id', person.id)
    } else if (body.action === 'resume') {
      if (person.status !== 'stopped') throw new CampaignError('Only a stopped person can carry on.', 409)
      // The next email is worked out (and timed) by the reschedule below.
      await db
        .from('email_series_enrollments')
        .update({ status: 'active', stop_reason: null, error: null, next_send_at: now, updated_at: now })
        .eq('id', person.id)
      await rescheduleSeries(db, id)
    } else {
      throw new CampaignError('Unknown action.')
    }
    return NextResponse.json({ ok: true })
  })
}
