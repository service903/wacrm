// ============================================================
// WhatsApp Business Calling (Cloud API), answered in the browser.
//
// Customer calls in:  Meta sends a `calls` webhook "connect" event
//   with an SDP offer -> we store a ringing row (realtime rings every
//   open CRM tab) -> an agent clicks Answer, the browser builds an SDP
//   answer -> we send pre_accept + accept -> audio flows browser <->
//   Meta directly (WebRTC). A "terminate" event closes the row.
// Business calls out:  needs the customer's permission first (an
//   interactive call_permission_request). The browser builds an SDP
//   offer -> we send "connect" -> Meta's SDP answer arrives on the
//   webhook and is stored on the row for the browser to apply.
//
// Meta's audio is Opus over ICE / DTLS / SRTP, which browsers speak
// natively, so no media server is needed.
// ============================================================

import { META_API_BASE, recipientFields, throwMetaError } from '@/lib/whatsapp/meta-api'
import { demoAwareFetch } from '@/lib/whatsapp/demo-whatsapp'

// Demo companies: answered locally, never sent to Meta.
const fetch = demoAwareFetch

/** Columns the browser needs for a call row. */
export const CALL_COLUMNS =
  'id, wa_call_id, direction, status, contact_id, conversation_id, contact_label, sdp_offer, sdp_answer, answered_by, created_by, started_at, ended_at, duration_seconds, created_at'

/** SDP must look like SDP and stay a sane size. */
export function isPlausibleSdp(sdp: unknown): sdp is string {
  return typeof sdp === 'string' && sdp.length < 20_000 && sdp.startsWith('v=0') && sdp.includes('m=audio')
}

async function callsRequest(args: {
  phoneNumberId: string
  accessToken: string
  body: Record<string, unknown>
}): Promise<Record<string, unknown>> {
  const res = await fetch(`${META_API_BASE}/${args.phoneNumberId}/calls`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${args.accessToken}` },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...args.body }),
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  return (await res.json().catch(() => ({}))) as Record<string, unknown>
}

/** Answer a customer's call: pre_accept, then accept, with the same SDP. */
export async function acceptCall(args: {
  phoneNumberId: string
  accessToken: string
  callId: string
  sdpAnswer: string
}): Promise<void> {
  const session = { sdp_type: 'answer', sdp: args.sdpAnswer }
  await callsRequest({ ...args, body: { call_id: args.callId, action: 'pre_accept', session } })
  await callsRequest({ ...args, body: { call_id: args.callId, action: 'accept', session } })
}

export async function rejectCall(args: { phoneNumberId: string; accessToken: string; callId: string }) {
  await callsRequest({ ...args, body: { call_id: args.callId, action: 'reject' } })
}

export async function terminateCall(args: { phoneNumberId: string; accessToken: string; callId: string }) {
  await callsRequest({ ...args, body: { call_id: args.callId, action: 'terminate' } })
}

/** Start a call to a customer who gave permission. Returns Meta's call id. */
export async function startCall(args: {
  phoneNumberId: string
  accessToken: string
  to: string
  sdpOffer: string
}): Promise<string> {
  const target = recipientFields(args.to)
  delete target.recipient_type
  const data = await callsRequest({
    ...args,
    body: { ...target, action: 'connect', session: { sdp_type: 'offer', sdp: args.sdpOffer } },
  })
  const id = (data.calls as Array<{ id?: string }> | undefined)?.[0]?.id
  if (!id) throw new Error('Meta did not return a call id.')
  return id
}

/** Meta error: no permission to call this customer. */
export const NO_CALL_PERMISSION_CODE = 138006

export interface CallingSettings {
  status: 'ENABLED' | 'DISABLED'
  callIconVisibility: string | null
  callbackPermission: string | null
}

export async function getCallingSettings(args: {
  phoneNumberId: string
  accessToken: string
}): Promise<CallingSettings> {
  const res = await fetch(`${META_API_BASE}/${args.phoneNumberId}/settings`, {
    headers: { Authorization: `Bearer ${args.accessToken}` },
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  const data = (await res.json()) as { calling?: Record<string, unknown> }
  const c = data.calling ?? {}
  return {
    status: c.status === 'ENABLED' ? 'ENABLED' : 'DISABLED',
    callIconVisibility: typeof c.call_icon_visibility === 'string' ? c.call_icon_visibility : null,
    callbackPermission:
      typeof c.callback_permission_status === 'string' ? c.callback_permission_status : null,
  }
}

/**
 * Turn calling on or off for the number. On also shows the call button
 * in customers' WhatsApp and lets a customer who calls in be called
 * back (Meta's "callback permission").
 */
export async function setCallingEnabled(args: {
  phoneNumberId: string
  accessToken: string
  enabled: boolean
}): Promise<void> {
  const calling: Record<string, unknown> = args.enabled
    ? { status: 'ENABLED', call_icon_visibility: 'DEFAULT', callback_permission_status: 'ENABLED' }
    : { status: 'DISABLED' }
  const res = await fetch(`${META_API_BASE}/${args.phoneNumberId}/settings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${args.accessToken}` },
    body: JSON.stringify({ calling }),
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
}

// ------------------------------------------------------------
// Webhook parsing (field "calls")
// ------------------------------------------------------------

export type CallEvent =
  | {
      kind: 'connect'
      callId: string
      direction: 'inbound' | 'outbound'
      /** Customer phone (inbound: caller; outbound: callee). */
      customerPhone: string | null
      customerUserId: string | null
      sdpType: 'offer' | 'answer' | null
      sdp: string | null
      at: string | null
    }
  | {
      kind: 'terminate'
      callId: string
      direction: 'inbound' | 'outbound'
      failed: boolean
      startedAt: string | null
      endedAt: string | null
      durationSeconds: number | null
      error: string | null
    }
  | { kind: 'status'; callId: string; status: 'RINGING' | 'ACCEPTED' | 'REJECTED' }

function unixToIso(v: unknown): string | null {
  const n = typeof v === 'string' ? Number.parseInt(v, 10) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : null
}

function s(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** Every call event in one `calls` change value. Never throws. */
export function parseCallEvents(value: unknown): CallEvent[] {
  if (!value || typeof value !== 'object') return []
  const v = value as { calls?: unknown; statuses?: unknown }
  const out: CallEvent[] = []

  for (const raw of Array.isArray(v.calls) ? v.calls : []) {
    if (!raw || typeof raw !== 'object') continue
    const c = raw as Record<string, unknown>
    const callId = s(c.id)
    if (!callId) continue
    const direction = c.direction === 'BUSINESS_INITIATED' ? 'outbound' : 'inbound'
    if (c.event === 'connect') {
      const session = (c.session ?? {}) as Record<string, unknown>
      const sdpType = session.sdp_type === 'offer' || session.sdp_type === 'answer' ? session.sdp_type : null
      out.push({
        kind: 'connect',
        callId,
        direction,
        customerPhone: direction === 'inbound' ? s(c.from) : s(c.to),
        customerUserId: direction === 'inbound' ? s(c.from_user_id) : s(c.to_user_id),
        sdpType,
        sdp: isPlausibleSdp(session.sdp) ? session.sdp : null,
        at: unixToIso(c.timestamp),
      })
    } else if (c.event === 'terminate') {
      const startedAt = unixToIso(c.start_time)
      const endedAt = unixToIso(c.end_time)
      // Meta's own `duration` has been seen to disagree with the times.
      const duration =
        startedAt && endedAt
          ? Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000))
          : typeof c.duration === 'number'
            ? c.duration
            : null
      const errors = Array.isArray(c.errors) ? (c.errors as Array<Record<string, unknown>>) : []
      out.push({
        kind: 'terminate',
        callId,
        direction,
        failed: c.status === 'FAILED',
        startedAt,
        endedAt,
        durationSeconds: startedAt ? duration : null,
        error: errors[0] ? s(errors[0].message) ?? String(errors[0].code ?? '') : null,
      })
    }
  }

  for (const raw of Array.isArray(v.statuses) ? v.statuses : []) {
    if (!raw || typeof raw !== 'object') continue
    const st = raw as Record<string, unknown>
    const callId = s(st.id)
    if (!callId || st.type !== 'call') continue
    if (st.status === 'RINGING' || st.status === 'ACCEPTED' || st.status === 'REJECTED') {
      out.push({ kind: 'status', callId, status: st.status })
    }
  }
  return out
}

/** "3:07" / "1:02:09". */
export function formatCallDuration(seconds: number): string {
  const sec = Math.max(0, Math.round(seconds))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const r = String(sec % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`
}

/** One-line chat log for a finished call. */
export function callLogText(args: {
  direction: 'inbound' | 'outbound'
  status: string
  durationSeconds: number | null
}): string {
  const { direction, status, durationSeconds } = args
  if (status === 'completed' && durationSeconds !== null) {
    return `📞 ${direction === 'inbound' ? 'Incoming' : 'Outgoing'} voice call - ${formatCallDuration(durationSeconds)}`
  }
  if (direction === 'inbound') return status === 'rejected' ? '📞 Declined voice call' : '📞 Missed voice call'
  if (status === 'rejected') return '📞 Voice call declined by customer'
  if (status === 'failed') return '📞 Voice call failed'
  return '📞 Voice call not answered'
}

/** Ask the customer for permission to call them (inside the 24h window). */
export async function sendCallPermissionRequest(args: {
  phoneNumberId: string
  accessToken: string
  to: string
  bodyText: string
  contextMessageId?: string
}): Promise<{ messageId: string }> {
  const body: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    ...recipientFields(args.to),
    type: 'interactive',
    interactive: {
      type: 'call_permission_request',
      action: { name: 'call_permission_request' },
      body: { text: args.bodyText.slice(0, 1024) },
    },
  }
  if (args.contextMessageId) body.context = { message_id: args.contextMessageId }
  const res = await fetch(`${META_API_BASE}/${args.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${args.accessToken}` },
    body: JSON.stringify(body),
  })
  if (!res.ok) await throwMetaError(res, `Meta API error: ${res.status}`)
  const data = await res.json()
  return { messageId: data.messages[0].id }
}
