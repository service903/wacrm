// ============================================================
// /api/calls - WhatsApp voice calls (migration 066).
//
//   GET  - calls ringing or in progress now (for a tab that just
//          opened; afterwards realtime keeps it current). Any member.
//   POST { conversationId, sdp } - call the customer (agent+). The
//          browser made the SDP offer; Meta's answer arrives on the
//          webhook and lands on the row.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { CALL_COLUMNS, NO_CALL_PERMISSION_CODE, isPlausibleSdp, startCall } from '@/lib/calls/whatsapp-calls'
import { loadAccountWhatsApp } from '@/lib/whatsapp/account-config'
import { MetaApiError } from '@/lib/whatsapp/meta-api'
import { normalizePhone } from '@/lib/whatsapp/phone-utils'

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const since = new Date(Date.now() - 2 * 3600_000).toISOString()
    const { data, error } = await supabase
      .from('calls')
      .select(CALL_COLUMNS)
      .eq('account_id', accountId)
      .in('status', ['ringing', 'answering', 'in_progress'])
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(10)
    if (error) return NextResponse.json({ calls: [] })
    return NextResponse.json({ calls: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const body = (await request.json().catch(() => ({}))) as { conversationId?: unknown; sdp?: unknown }
    if (typeof body.conversationId !== 'string') {
      return NextResponse.json({ error: 'Open a chat first.' }, { status: 400 })
    }
    if (!isPlausibleSdp(body.sdp)) {
      return NextResponse.json({ error: 'Your browser could not prepare the call.' }, { status: 400 })
    }
    const { data: conv } = await supabase
      .from('conversations')
      .select('id, contact:contacts(id, name, phone)')
      .eq('id', body.conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    const contact = (Array.isArray(conv?.contact) ? conv?.contact[0] : conv?.contact) as
      | { id: string; name?: string | null; phone?: string | null }
      | undefined
    const phone = contact?.phone ? normalizePhone(contact.phone) : ''
    if (!conv || !contact || phone.length < 8) {
      return NextResponse.json({ error: 'This contact has no phone number to call.' }, { status: 400 })
    }
    const wa = await loadAccountWhatsApp(accountId)
    if (!wa) return NextResponse.json({ error: 'Connect WhatsApp first.' }, { status: 400 })

    let callId: string
    try {
      callId = await startCall({ ...wa, to: phone, sdpOffer: body.sdp })
    } catch (err) {
      if (err instanceof MetaApiError && err.code === NO_CALL_PERMISSION_CODE) {
        return NextResponse.json(
          { error: 'This customer has not allowed calls yet.', needsPermission: true },
          { status: 409 },
        )
      }
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'WhatsApp could not start the call.' },
        { status: 400 },
      )
    }

    // The webhook may already have stored Meta's answer under this call id.
    const { data: row, error } = await supabaseAdmin()
      .from('calls')
      .upsert(
        {
          account_id: accountId,
          contact_id: contact.id,
          conversation_id: conv.id,
          wa_call_id: callId,
          direction: 'outbound',
          contact_label: contact.name || contact.phone,
          sdp_offer: body.sdp,
          answered_by: userId,
          created_by: userId,
        },
        { onConflict: 'wa_call_id' },
      )
      .select(CALL_COLUMNS)
      .single()
    if (error) console.error('[calls] saving outgoing call failed:', error)
    return NextResponse.json({ call: row ?? { wa_call_id: callId } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
