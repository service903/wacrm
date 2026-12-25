// ============================================================
// CRM insights (migration 119): inactive deals, the lead score and
// the won and lost report. Pure, so the rules can be tested.
// ============================================================

export const LOST_REASONS = ['price', 'competitor', 'no_reply', 'not_needed', 'not_available', 'other'] as const
export type LostReason = (typeof LOST_REASONS)[number]

export const LEAD_SOURCES = ['ad', 'form', 'whatsapp', 'website', 'referral', 'walk_in', 'phone', 'other'] as const
export type LeadSource = (typeof LEAD_SOURCES)[number]

/** An open deal with nothing happening for this long is inactive. */
export const INACTIVE_DAYS = 7

const DAY = 86_400_000

const time = (value: string | null | undefined): number => {
  const t = value ? Date.parse(value) : NaN
  return Number.isNaN(t) ? 0 : t
}

/** When the deal or its customer's chat last moved. */
export function lastActivity(dealUpdatedAt: string | null | undefined, lastMessageAt: string | null | undefined): number {
  return Math.max(time(dealUpdatedAt), time(lastMessageAt))
}

/** Whole days without activity; 0 when there is nothing to measure from. */
export function idleDays(activityAt: number, now: number): number {
  return activityAt > 0 ? Math.max(0, Math.floor((now - activityAt) / DAY)) : 0
}

export type Heat = 'hot' | 'warm' | 'cold'

export interface ScoreInput {
  /** The customer's latest WhatsApp message. */
  lastInboundAt?: string | null
  /** 0 for the first stage, 1 for the last one. */
  stageProgress: number
  expectedCloseDate?: string | null
  value: number
  assigned: boolean
  idle: number
}

/**
 * 0 to 100. The customer writing recently counts most (40), then how
 * far the deal has come (30), a close date in sight (15) and the deal
 * being looked after: a value, a salesperson, recent activity (5 each).
 */
export function leadScore(input: ScoreInput, now: number): number {
  let score = 0
  const inbound = time(input.lastInboundAt)
  if (inbound) {
    const days = (now - inbound) / DAY
    score += days <= 2 ? 40 : days <= 7 ? 25 : days <= 30 ? 10 : 0
  }
  score += Math.round(30 * Math.min(1, Math.max(0, input.stageProgress)))
  if (input.expectedCloseDate) {
    // A date means the whole of that day.
    const left = (time(`${input.expectedCloseDate}T23:59:59`) - now) / DAY
    if (left >= 0) score += left <= 31 ? 15 : 8
  }
  if (input.value > 0) score += 5
  if (input.assigned) score += 5
  if (input.idle < INACTIVE_DAYS) score += 5
  return score
}

export function heatOf(score: number): Heat {
  return score >= 65 ? 'hot' : score >= 35 ? 'warm' : 'cold'
}

// ------------------------------------------------------------
// Won and lost report
// ------------------------------------------------------------

export type Period = 'month' | 'quarter' | 'year' | 'all'

/** The first moment the period covers, in the viewer's own time. */
export function periodStart(period: Period, now: Date): number {
  if (period === 'all') return 0
  if (period === 'year') return new Date(now.getFullYear(), 0, 1).getTime()
  // "Last 3 months" is this month and the two before it.
  const back = period === 'quarter' ? 2 : 0
  return new Date(now.getFullYear(), now.getMonth() - back, 1).getTime()
}

export interface ReportDeal {
  status?: string | null
  value?: number | string | null
  assigned_to?: string | null
  source?: string | null
  lost_reason?: string | null
  closed_at?: string | null
  updated_at?: string | null
}

export interface Tally {
  won: number
  lost: number
  wonValue: number
  lostValue: number
}

export interface Row extends Tally {
  /** Salesperson id, source or reason; '' when not recorded. */
  key: string
}

export interface Report {
  total: Tally
  bySalesperson: Row[]
  bySource: Row[]
  byReason: Row[]
}

const empty = (): Tally => ({ won: 0, lost: 0, wonValue: 0, lostValue: 0 })

function add(tally: Tally, deal: ReportDeal) {
  const value = Number(deal.value || 0)
  if (deal.status === 'won') {
    tally.won++
    tally.wonValue += value
  } else {
    tally.lost++
    tally.lostValue += value
  }
}

/** Won as a share of closed deals, in whole percent; null with none closed. */
export function winRate(tally: Tally): number | null {
  const closed = tally.won + tally.lost
  return closed ? Math.round((100 * tally.won) / closed) : null
}

export function buildReport(deals: ReportDeal[], since: number): Report {
  const total = empty()
  const groups = [new Map<string, Row>(), new Map<string, Row>(), new Map<string, Row>()]
  const into = (map: Map<string, Row>, key: string, deal: ReportDeal) => {
    let row = map.get(key)
    if (!row) map.set(key, (row = { key, ...empty() }))
    add(row, deal)
  }
  for (const deal of deals) {
    if (deal.status !== 'won' && deal.status !== 'lost') continue
    if (time(deal.closed_at ?? deal.updated_at) < since) continue
    add(total, deal)
    into(groups[0], deal.assigned_to ?? '', deal)
    into(groups[1], deal.source ?? '', deal)
    if (deal.status === 'lost') into(groups[2], deal.lost_reason ?? '', deal)
  }
  const [people, sources, reasons] = groups.map((m) => [...m.values()])
  const bestFirst = (a: Row, b: Row) => b.wonValue - a.wonValue || b.won - a.won || b.lost - a.lost
  return {
    total,
    bySalesperson: people.sort(bestFirst),
    bySource: sources.sort(bestFirst),
    byReason: reasons.sort((a, b) => b.lost - a.lost || b.lostValue - a.lostValue),
  }
}
