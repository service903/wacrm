/** Feedback about the app itself: when to ask, and what an answer holds. */

export const ASK_AFTER_DAYS = 30
export const ASK_AGAIN_DAYS = 7
export const MAX_LATER = 3

export const EASE_OPTIONS = ['very_easy', 'easy', 'okay', 'difficult'] as const
export const PAY_OPTIONS = ['yes', 'maybe', 'no'] as const

export interface FeedbackState {
  submitted_at: string | null
  later_count: number
  ask_after: string | null
}

export function shouldAsk(createdAt: string, row: FeedbackState | null, now = new Date()): boolean {
  const age = now.getTime() - new Date(createdAt).getTime()
  if (!(age >= ASK_AFTER_DAYS * 86_400_000)) return false
  if (!row) return true
  if (row.submitted_at || row.later_count >= MAX_LATER) return false
  return !row.ask_after || new Date(row.ask_after).getTime() <= now.getTime()
}

export interface FeedbackAnswer {
  rating: number
  ease: (typeof EASE_OPTIONS)[number]
  liked: string | null
  improve: string | null
  would_pay: (typeof PAY_OPTIONS)[number]
  can_quote: boolean
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 2000) : null)

/** The answer from a request body, or null when a required part is missing. */
export function parseAnswer(body: unknown): FeedbackAnswer | null {
  const b = (body ?? {}) as Record<string, unknown>
  const rating = Number(b.rating)
  const ease = EASE_OPTIONS.find((o) => o === b.ease)
  const would_pay = PAY_OPTIONS.find((o) => o === b.wouldPay)
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !ease || !would_pay) return null
  return { rating, ease, would_pay, liked: text(b.liked), improve: text(b.improve), can_quote: b.canQuote === true }
}
