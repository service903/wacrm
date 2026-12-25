// ============================================================
// Campaign results (migration 123): what happened under each message.
// Pure, so the counting rules can be tested.
//
// A reply counts for the last WhatsApp message the contact got from the
// campaign before writing, if they wrote within seven days of it. Each
// contact counts once for a message.
// ============================================================

export const REPLY_WINDOW_MS = 7 * 86_400_000

export interface SendRecord {
  step_id: string
  contact_id: string
  channel: 'whatsapp' | 'email'
  status: 'sending' | 'sent' | 'skipped' | 'failed' | 'filtered'
  error: string | null
  message_id: string | null
  sent_at: string | null
  delivered_at?: string | null
  opened_at?: string | null
  clicked_at?: string | null
  bounced_at?: string | null
}

export interface WhatsAppStatus {
  status: string | null
  error: string | null
}

export interface StepResult {
  sent: number
  delivered: number
  /** WhatsApp only. */
  read: number
  replied: number
  /** Email only. */
  opened: number
  clicked: number
  not_sent: number
  /** Left out by the message's condition. */
  filtered: number
  reason: string | null
}

const empty = (): StepResult => ({
  sent: 0,
  delivered: 0,
  read: 0,
  replied: 0,
  opened: 0,
  clicked: 0,
  not_sent: 0,
  filtered: 0,
  reason: null,
})

export function stepResults(
  sends: SendRecord[],
  whatsapp: Map<string, WhatsAppStatus>,
  replies: Map<string, number[]>,
): Record<string, StepResult> {
  const out: Record<string, StepResult> = {}
  const result = (id: string) => (out[id] ??= empty())
  /** Each contact's WhatsApp sends, to find which one a reply answers. */
  const byContact = new Map<string, { at: number; step: string }[]>()

  for (const s of sends) {
    if (s.status === 'sending') continue
    const r = result(s.step_id)
    if (s.status === 'filtered') {
      r.filtered++
      continue
    }
    const message = s.message_id ? whatsapp.get(s.message_id) : undefined
    // WhatsApp accepts a message first and can refuse to deliver it later.
    const failedLater = message?.status === 'failed' || Boolean(s.bounced_at)
    if (s.status !== 'sent' || failedLater) {
      r.not_sent++
      r.reason = (s.bounced_at ? 'The email bounced' : (message?.error ?? s.error)) ?? r.reason
      continue
    }
    r.sent++
    if (s.channel === 'email') {
      if (s.delivered_at || s.opened_at || s.clicked_at) r.delivered++
      if (s.opened_at || s.clicked_at) r.opened++
      if (s.clicked_at) r.clicked++
    } else {
      if (message?.status === 'delivered' || message?.status === 'read') r.delivered++
      if (message?.status === 'read') r.read++
      if (s.sent_at) {
        const list = byContact.get(s.contact_id) ?? []
        list.push({ at: Date.parse(s.sent_at), step: s.step_id })
        byContact.set(s.contact_id, list)
      }
    }
  }

  for (const [contact, list] of byContact) {
    list.sort((a, b) => a.at - b.at)
    const answered = new Set<string>()
    for (const at of replies.get(contact) ?? []) {
      const before = list.filter((x) => x.at < at).at(-1)
      if (before && at - before.at <= REPLY_WINDOW_MS) answered.add(before.step)
    }
    for (const step of answered) result(step).replied++
  }
  return out
}
