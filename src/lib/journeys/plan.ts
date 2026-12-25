// ============================================================
// Campaigns (migration 122): the pure rules. What a step may hold, and
// when each message is due. Called "journeys" in code so they are not
// mixed up with one off email campaigns.
// ============================================================

import { zonedParts, zonedToUtc } from '@/lib/appointments/time'

export const MAX_STEPS = 12
export const MAX_PEOPLE = 5_000

export type Channel = 'whatsapp' | 'email'
export type JourneyStatus = 'draft' | 'running' | 'stopped' | 'completed'

export interface StepInput {
  day_offset: number
  channel: Channel
  template_name: string | null
  template_language: string | null
  template_params: string[]
  subject: string
  body: string
}

export interface JourneyAudience {
  type: 'all' | 'tags'
  tagIds: string[]
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '')

function wholeNumber(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function parseAudience(v: unknown): JourneyAudience {
  const a = (v ?? {}) as { type?: unknown; tagIds?: unknown }
  if (a.type === 'all') return { type: 'all', tagIds: [] }
  const ids = Array.isArray(a.tagIds) ? a.tagIds.filter((x): x is string => typeof x === 'string' && UUID_RE.test(x)) : []
  return { type: 'tags', tagIds: [...new Set(ids)].slice(0, 50) }
}

export const parseSendHour = (v: unknown) => wholeNumber(v, 0, 23, 10)

export function parseTimeZone(v: unknown): string {
  if (typeof v === 'string' && v.length <= 64) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: v })
      return v
    } catch {
      // Not a zone this server knows.
    }
  }
  return 'Asia/Kolkata'
}

/** Steps in the order they go out. Same day steps keep the order given. */
export function parseSteps(v: unknown): StepInput[] {
  if (!Array.isArray(v)) return []
  return v
    .slice(0, MAX_STEPS)
    .map((raw): StepInput => {
      const s = (raw ?? {}) as Record<string, unknown>
      const channel: Channel = s.channel === 'email' ? 'email' : 'whatsapp'
      return {
        day_offset: wholeNumber(s.day_offset, 0, 365, 0),
        channel,
        template_name: channel === 'whatsapp' ? text(s.template_name, 512) || null : null,
        template_language: channel === 'whatsapp' ? text(s.template_language, 20) || null : null,
        template_params:
          channel === 'whatsapp' && Array.isArray(s.template_params)
            ? s.template_params.slice(0, 20).map((p) => text(p, 500))
            : [],
        subject: channel === 'email' ? text(s.subject, 250) : '',
        body: channel === 'email' ? text(s.body, 20_000) : '',
      }
    })
    .sort((a, b) => a.day_offset - b.day_offset)
}

/** Why the campaign cannot start yet, or null. */
export function startProblem(steps: StepInput[], audience: JourneyAudience): string | null {
  if (audience.type === 'tags' && audience.tagIds.length === 0) return 'Choose who receives the campaign.'
  if (steps.length === 0) return 'Add at least one message.'
  for (const [i, s] of steps.entries()) {
    const n = i + 1
    if (s.channel === 'whatsapp') {
      if (!s.template_name) return `Message ${n}: choose a WhatsApp template.`
      if (s.template_params.some((p) => !p.trim())) return `Message ${n}: fill in every blank of the template.`
    } else if (!s.subject.trim() || !s.body.trim()) {
      return `Message ${n}: an email needs a subject and a message.`
    }
  }
  return null
}

/**
 * When a message is due, `days` after `from`. Today means now; a later
 * day means the send hour on that date in the campaign's time zone.
 */
export function dueAt(from: Date, days: number, sendHour: number, timeZone: string): Date {
  if (days <= 0) return from
  const p = zonedParts(from, timeZone)
  const day = new Date(Date.UTC(p.year, p.month - 1, p.day + days)).toISOString().slice(0, 10)
  return zonedToUtc(day, `${String(sendHour).padStart(2, '0')}:00`, timeZone)
}

/** The blanks a WhatsApp template step may use. */
export function fillWords(value: string, contact: { name?: string | null; company?: string | null }): string {
  const name = contact.name?.trim() ?? ''
  const words: Record<string, string> = {
    'contact.name': name || 'there',
    'contact.first_name': name.split(/\s+/)[0] || 'there',
    'contact.company': contact.company?.trim() || '-',
  }
  return value.replace(/\{\{\s*(contact\.\w+)\s*\}\}/g, (_, key: string) => words[key] ?? '')
}
