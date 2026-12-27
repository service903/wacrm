// ============================================================
// Campaigns (migration 122): the pure rules. What a step may hold, and
// when each message is due. Called "journeys" in code so they are not
// mixed up with one off email campaigns.
// ============================================================

import { zonedParts, zonedToUtc } from '@/lib/appointments/time'

export const MAX_STEPS = 12
export const MAX_PEOPLE = 5_000
export const MAX_TEXT = 20_000
export const MAX_HTML = 200_000

export type Channel = 'whatsapp' | 'email'
export type JourneyStatus = 'draft' | 'running' | 'stopped' | 'completed'

export const CONDITIONS = ['always', 'read', 'not_read', 'clicked', 'not_clicked', 'replied', 'not_replied'] as const
export type Condition = (typeof CONDITIONS)[number]

/** Replies are only seen on WhatsApp, and clicks only in emails. */
export function conditionFits(c: Condition, earlier: Channel): boolean {
  if (c === 'replied' || c === 'not_replied') return earlier === 'whatsapp'
  if (c === 'clicked' || c === 'not_clicked') return earlier === 'email'
  return true
}

export interface StepInput {
  /** Send only if the message at condition_position was read or answered. */
  condition: Condition
  condition_position: number | null
  day_offset: number
  channel: Channel
  template_name: string | null
  template_language: string | null
  template_params: string[]
  subject: string
  body: string
  /** 'html': a pasted design, sent as it is. */
  body_format: 'markup' | 'html'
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
  const sorted = v
    .slice(0, MAX_STEPS)
    .map((raw, index) => {
      const s = (raw ?? {}) as Record<string, unknown>
      const channel: Channel = s.channel === 'email' ? 'email' : 'whatsapp'
      const condition = CONDITIONS.find((c) => c === s.condition) ?? 'always'
      const step: StepInput = {
        condition,
        condition_position: condition === 'always' ? null : wholeNumber(s.condition_position, 1, MAX_STEPS, 1),
        day_offset: wholeNumber(s.day_offset, 0, 365, 0),
        channel,
        template_name: channel === 'whatsapp' ? text(s.template_name, 512) || null : null,
        template_language: channel === 'whatsapp' ? text(s.template_language, 20) || null : null,
        template_params:
          channel === 'whatsapp' && Array.isArray(s.template_params)
            ? s.template_params.slice(0, 20).map((p) => text(p, 500))
            : [],
        subject: channel === 'email' ? text(s.subject, 250) : '',
        body_format: channel === 'email' && s.body_format === 'html' ? 'html' : 'markup',
        body: channel === 'email' ? text(s.body, s.body_format === 'html' ? MAX_HTML : MAX_TEXT) : '',
      }
      return { step, index }
    })
    .sort((a, b) => a.step.day_offset - b.step.day_offset)

  // Sorting can move the message a condition points at.
  const movedTo = new Map(sorted.map((x, i) => [x.index + 1, i + 1]))
  return sorted.map(({ step }) => ({
    ...step,
    condition_position:
      step.condition_position === null ? null : (movedTo.get(step.condition_position) ?? step.condition_position),
  }))
}

/** What one message still needs before it can be sent, or null. */
export function stepProblem(s: StepInput): string | null {
  if (s.channel === 'whatsapp') {
    if (!s.template_name) return 'choose a WhatsApp template'
    if (s.template_params.some((p) => !p.trim())) return 'fill in every blank of the template'
  } else if (!s.subject.trim() || !s.body.trim()) {
    return 'an email needs a subject and a message'
  }
  return null
}

/** Why the campaign cannot start yet, or null. */
export function startProblem(steps: StepInput[], audience: JourneyAudience, stopOnReply = false): string | null {
  if (audience.type === 'tags' && audience.tagIds.length === 0) return 'Choose who receives the campaign.'
  if (steps.length === 0) return 'Add at least one message.'
  for (const [i, s] of steps.entries()) {
    const n = i + 1
    if (s.condition !== 'always') {
      const earlier = steps[(s.condition_position ?? 0) - 1]
      if (!earlier || (s.condition_position as number) >= n || earlier.day_offset >= s.day_offset) {
        return `Message ${n}: its condition needs a message on an earlier day.`
      }
      if (!conditionFits(s.condition, earlier.channel)) {
        return earlier.channel === 'email'
          ? `Message ${n}: replies can only be checked for a WhatsApp message.`
          : `Message ${n}: clicks can only be checked for an email.`
      }
      if (s.condition === 'replied' && stopOnReply) {
        return `Message ${n}: turn off "Stop when someone replies" to send after a reply.`
      }
    }
    const problem = stepProblem(s)
    if (problem) return `Message ${n}: ${problem}.`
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

/** What is known about the earlier message a condition looks at. */
export interface EarlierMessage {
  sent: boolean
  read: boolean
  clicked: boolean
  replied: boolean
}

/** A contact who never got the earlier message matches no condition. */
export function conditionMet(condition: Condition, earlier: EarlierMessage): boolean {
  if (condition === 'always') return true
  if (!earlier.sent) return false
  if (condition === 'read') return earlier.read || earlier.replied
  if (condition === 'not_read') return !earlier.read && !earlier.replied
  if (condition === 'clicked') return earlier.clicked
  if (condition === 'not_clicked') return !earlier.clicked
  return condition === 'replied' ? earlier.replied : !earlier.replied
}

/** Who joins a running campaign: matching contacts never in it before. */
export function pickJoiners(matching: string[], known: Set<string>, optedOut: Set<string>): string[] {
  const room = Math.max(0, MAX_PEOPLE - known.size)
  return [...new Set(matching)].filter((id) => !known.has(id) && !optedOut.has(id)).slice(0, room)
}

/** The blanks a WhatsApp template step may use. */
export function fillWords(
  value: string,
  contact: { name?: string | null; company?: string | null },
  /** Applied to each filled in word, for HTML. */
  escape: (s: string) => string = (s) => s,
): string {
  const name = contact.name?.trim() ?? ''
  const words: Record<string, string> = {
    'contact.name': name || 'there',
    'contact.first_name': name.split(/\s+/)[0] || 'there',
    'contact.company': contact.company?.trim() || '-',
  }
  return value.replace(/\{\{\s*(contact\.\w+)\s*\}\}/g, (_, key: string) => escape(words[key] ?? ''))
}
