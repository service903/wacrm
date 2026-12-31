// ============================================================
// /api/appointments/meet-link (migration 135)
//   GET  every member's saved video meeting link (any member)
//   PUT  { link } saves the caller's own link (agent+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { loadBookingSettings } from '@/lib/appointments/appointments'
import { cleanMeetLink, isMeetLink } from '@/lib/appointments/meet-link'

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const [{ data, error }, booking] = await Promise.all([
      db.from('profiles').select('user_id, meet_link').eq('account_id', accountId),
      loadBookingSettings(db, accountId),
    ])
    // Before migration 135 only the booking page link is known.
    if (error) console.error('[meet-link] read failed:', error.message)
    const links: Record<string, string> = {}
    // The booking page link belongs to the person who takes those bookings.
    if (booking?.staff_id && booking.meet_link) links[booking.staff_id] = booking.meet_link
    for (const p of (data ?? []) as { user_id: string; meet_link: string }[]) {
      if (p.meet_link) links[p.user_id] = p.meet_link
    }
    return NextResponse.json({ links })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as { link?: unknown }
    const link = cleanMeetLink(typeof body.link === 'string' ? body.link : '')
    if (!isMeetLink(link)) return NextResponse.json({ error: 'The meeting link must start with https://' }, { status: 400 })
    const { error } = await supabaseAdmin()
      .from('profiles')
      .update({ meet_link: link })
      .eq('user_id', userId)
      .eq('account_id', accountId)
    if (error) throw error
    return NextResponse.json({ link })
  } catch (err) {
    return toErrorResponse(err)
  }
}
