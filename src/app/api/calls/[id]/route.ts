// ============================================================
// /api/calls/[id] - one WhatsApp call (agent+).
//
//   GET  - the row (the browser polls this while it waits for Meta,
//          in case a realtime event is missed)
//   POST { action: "answer", sdp } - pick up a ringing customer call;
//          the first agent wins, everyone else's ringing stops
//        { action: "reject" } - decline it
//        { action: "hangup" } - end a call; the final state and the
//          chat log come from Meta's terminate webhook
// ============================================================

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  CALL_COLUMNS,
  acceptCall,
  isPlausibleSdp,
  rejectCall,
  terminateCall,
} from '@/lib/calls/whatsapp-calls'
import { loadAccountWhatsApp } from '@/lib/whatsapp/account-config'

type Params = { params: Promise<{ id: string }> }

function message(err: unknown): string {
  return err instanceof Error ? err.message : 'WhatsApp did not answer.'
}

export async function GET(_request: Request, { params }: Params) {
  try {
    const { supabase, accountId } = await requireRole('agent')
    const { id } = await params
    const { data } = await supabase.from('calls').select(CALL_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!data) return NextResponse.json({ error: 'Call not found.' }, { status: 404 })
    return NextResponse.json({ call: data })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; sdp?: unknown }
    const db = supabaseAdmin()
    const { data: call } = await db
      .from('calls')
      .select('id, wa_call_id, status, direction, answered_by')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!call) return NextResponse.json({ error: 'Call not found.' }, { status: 404 })
    const wa = await loadAccountWhatsApp(accountId)
    if (!wa) return NextResponse.json({ error: 'WhatsApp is not connected.' }, { status: 400 })
    const now = new Date().toISOString()

    if (body.action === 'answer') {
      if (!isPlausibleSdp(body.sdp)) {
        return NextResponse.json({ error: 'Your browser could not prepare the call.' }, { status: 400 })
      }
      // First agent to click wins.
      const { data: claimed } = await db
        .from('calls')
        .update({ status: 'answering', answered_by: userId, sdp_answer: body.sdp, updated_at: now })
        .eq('id', call.id)
        .eq('status', 'ringing')
        .select('id')
      if (!claimed || claimed.length === 0) {
        return NextResponse.json({ error: 'This call was already answered or has ended.' }, { status: 409 })
      }
      try {
        await acceptCall({ ...wa, callId: call.wa_call_id, sdpAnswer: body.sdp })
      } catch (err) {
        await db.from('calls').update({ status: 'failed', error: message(err), ended_at: now, updated_at: now }).eq('id', call.id)
        return NextResponse.json({ error: message(err) }, { status: 400 })
      }
      await db.from('calls').update({ status: 'in_progress', started_at: now, updated_at: now }).eq('id', call.id)
    } else if (body.action === 'reject') {
      if (call.status !== 'ringing') return NextResponse.json({ ok: true })
      await db.from('calls').update({ status: 'rejected', updated_at: now }).eq('id', call.id).eq('status', 'ringing')
      try {
        await rejectCall({ ...wa, callId: call.wa_call_id })
      } catch (err) {
        console.warn('[calls] reject failed:', message(err))
      }
    } else if (body.action === 'hangup') {
      try {
        await terminateCall({ ...wa, callId: call.wa_call_id })
      } catch (err) {
        // Already over at Meta's end - nothing more to do.
        console.warn('[calls] terminate failed:', message(err))
      }
    } else {
      return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }

    const { data: fresh } = await db.from('calls').select(CALL_COLUMNS).eq('id', call.id).single()
    return NextResponse.json({ call: fresh })
  } catch (err) {
    return toErrorResponse(err)
  }
}
