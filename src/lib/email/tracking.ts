// ============================================================
// Email campaign tracking (migration 084): Resend's delivery, open,
// click, bounce and spam-complaint events, as they arrive on the
// email webhook (/api/email/inbound).
//
// Resend only sends opened/clicked events when open and click tracking
// are turned on for the sending domain, and only sends any of these
// events when they are ticked on the webhook in Resend's dashboard.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js'

export type TrackingKind = 'delivered' | 'opened' | 'clicked' | 'bounced' | 'complained'

const EVENT_KINDS: Record<string, TrackingKind> = {
  'email.delivered': 'delivered',
  'email.opened': 'opened',
  'email.clicked': 'clicked',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
}

export interface TrackingEvent {
  providerId: string
  kind: TrackingKind
  at: string | null
  url: string | null
  bounceType: string | null
  bounceReason: string | null
}

export function isTrackingEventType(type: unknown): boolean {
  return typeof type === 'string' && type in EVENT_KINDS
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

function isoOrNull(v: unknown): string | null {
  const s = str(v)
  if (!s) return null
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** The parts of a Resend webhook event we record, or null for anything else. */
export function parseTrackingEvent(event: { type?: unknown; created_at?: unknown; data?: unknown }): TrackingEvent | null {
  const kind = typeof event.type === 'string' ? EVENT_KINDS[event.type] : undefined
  if (!kind || !event.data || typeof event.data !== 'object') return null
  const d = event.data as Record<string, unknown>
  const providerId = str(d.email_id)
  if (!providerId) return null

  const click = (d.click && typeof d.click === 'object' ? d.click : {}) as Record<string, unknown>
  const bounce = (d.bounce && typeof d.bounce === 'object' ? d.bounce : {}) as Record<string, unknown>
  const url = kind === 'clicked' ? str(click.link) ?? str(click.url) : null

  return {
    providerId,
    kind,
    at: isoOrNull(click.timestamp) ?? isoOrNull(event.created_at),
    url: url && /^https?:\/\//i.test(url) ? url.slice(0, 2000) : null,
    bounceType: kind === 'bounced' ? str(bounce.type) : null,
    bounceReason: kind === 'bounced' ? (str(bounce.message) ?? str(bounce.subType))?.slice(0, 500) ?? null : null,
  }
}

/** Records one event. Returns the campaign it belonged to, or null. */
export async function recordTrackingEvent(db: SupabaseClient, e: TrackingEvent): Promise<string | null> {
  const { data, error } = await db.rpc('email_campaign_track', {
    p_provider_id: e.providerId,
    p_event: e.kind,
    p_at: e.at,
    p_url: e.url,
    p_bounce_type: e.bounceType,
    p_bounce_reason: e.bounceReason,
  })
  if (error) throw new Error(error.message)
  return (data as string | null) ?? null
}
