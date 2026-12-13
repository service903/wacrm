// ============================================================
// Clinic tokens (migration 101). A fair queue for consultations:
// patients send "Book" on WhatsApp and get a token number with an
// estimated time, reception adds walk-ins and calls the next token,
// and WhatsApp tells patients when they are nearly up and when it is
// their turn. Times are India time. Pure helpers first, then the
// server parts.
// ============================================================

import { randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { supabaseAdmin } from '@/lib/flows/admin-client'
import type { InteractiveButtonsPayload } from '@/lib/whatsapp/interactive'
import { sendMessageToConversation } from '@/lib/whatsapp/send-message'

import { TOKEN_REPLY_PREFIX } from './reply-prefix'

export interface QueueSession {
  key: string
  name: string
  /** "17:00" */
  start: string
  end: string
}

export interface QueueSettings {
  enabled: boolean
  sessions: QueueSession[]
  /** 0 = Sunday ... 6 = Saturday */
  closed_days: number[]
  max_tokens: number
  minutes_per_patient: number
  alert_ahead: number
  opens_hours_before: number
  keywords: string[]
  display_token: string | null
}

export type TokenStatus = 'booked' | 'arrived' | 'called' | 'done' | 'skipped' | 'cancelled'

export interface ClinicToken {
  id: string
  account_id: string
  session_date: string
  session_key: string
  token_no: number
  contact_id: string | null
  conversation_id: string | null
  name: string | null
  phone: string | null
  status: TokenStatus
  source: 'whatsapp' | 'reception'
  soon_alerted_at: string | null
  called_at: string | null
  done_at: string | null
  created_at: string
}

export const TOKEN_COLUMNS =
  'id, account_id, session_date, session_key, token_no, contact_id, conversation_id, name, phone, status, source, soon_alerted_at, called_at, done_at, created_at'

export const DEFAULT_SESSIONS: QueueSession[] = [{ key: 'evening', name: 'Evening', start: '17:00', end: '20:00' }]
export const DEFAULT_KEYWORDS = ['book', 'token']
/** Statuses still in the queue (not yet seen). */
export const WAITING: TokenStatus[] = ['booked', 'arrived']

/** "Book", "book!", " BOOK " all match "book". Same rule as the catalog keyword. */
export function normalizeKeyword(v: string): string {
  return v.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim()
}

export function matchesKeyword(message: string, keywords: string[]): boolean {
  const said = normalizeKeyword(message)
  return Boolean(said) && keywords.some((k) => normalizeKeyword(k) === said)
}

const HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function hm(v: string): number {
  const m = HM_RE.exec(v)
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0
}

/** "17:30" → "5:30 pm" */
export function clock(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const mm = m % 60
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`
}

// ------------------------------------------------------------
// Settings
// ------------------------------------------------------------

function cleanSessions(raw: unknown): QueueSession[] | null {
  if (!Array.isArray(raw)) return null
  const out: QueueSession[] = []
  for (const r of raw.slice(0, 3)) {
    const o = (r ?? {}) as Record<string, unknown>
    const name = typeof o.name === 'string' ? o.name.replace(/\s+/g, ' ').trim().slice(0, 20) : ''
    const start = typeof o.start === 'string' ? o.start : ''
    const end = typeof o.end === 'string' ? o.end : ''
    if (!name || !HM_RE.test(start) || !HM_RE.test(end) || hm(end) <= hm(start)) return null
    let key = name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || `s${out.length + 1}`
    if (out.some((s) => s.key === key)) key = `${key.slice(0, 18)}${out.length + 1}`
    out.push({ key, name, start, end })
  }
  if (!out.length) return null
  const sorted = [...out].sort((a, b) => hm(a.start) - hm(b.start))
  for (let i = 1; i < sorted.length; i++) if (hm(sorted[i].start) < hm(sorted[i - 1].end)) return null
  return sorted
}

function cleanKeywords(raw: unknown): string[] | null {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : null
  if (!list) return null
  const out: string[] = []
  for (const v of list) {
    const k = String(v).trim().slice(0, 30)
    if (k && normalizeKeyword(k) && !out.some((o) => normalizeKeyword(o) === normalizeKeyword(k))) out.push(k)
  }
  return out.length >= 1 && out.length <= 10 ? out : null
}

function int(v: unknown, min: number, max: number, d: number): number {
  const n = Number(v)
  return Number.isInteger(n) && n >= min && n <= max ? n : d
}

export function normalizeQueueSettings(row: Record<string, unknown> | null): QueueSettings {
  const days = Array.isArray(row?.closed_days) ? (row!.closed_days as unknown[]).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [0]
  return {
    enabled: row?.enabled === true,
    sessions: cleanSessions(row?.sessions) ?? DEFAULT_SESSIONS,
    closed_days: [...new Set(days)].sort(),
    max_tokens: int(row?.max_tokens, 1, 300, 30),
    minutes_per_patient: int(row?.minutes_per_patient, 1, 120, 10),
    alert_ahead: int(row?.alert_ahead, 0, 20, 3),
    opens_hours_before: int(row?.opens_hours_before, 1, 20, 12),
    keywords: cleanKeywords(row?.keywords) ?? DEFAULT_KEYWORDS,
    display_token: typeof row?.display_token === 'string' && row.display_token ? row.display_token : null,
  }
}

export function parseQueueSettings(body: Record<string, unknown>): Omit<QueueSettings, 'display_token'> | { error: string } {
  const sessions = cleanSessions(body.sessions)
  if (!sessions) return { error: 'Give each session a name and a start and end time, without overlaps (up to 3).' }
  const keywords = cleanKeywords(body.keywords)
  if (!keywords) return { error: 'Add 1 to 10 keywords, separated by commas.' }
  const days = Array.isArray(body.closed_days) ? body.closed_days.map(Number) : []
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6) || new Set(days).size >= 7) return { error: 'Choose the days the clinic is closed (not every day).' }
  const check = (v: unknown, min: number, max: number, what: string) => {
    const n = Number(v)
    return Number.isInteger(n) && n >= min && n <= max ? null : `${what} must be ${min} to ${max}.`
  }
  const err =
    check(body.max_tokens, 1, 300, 'Tokens per session') ??
    check(body.minutes_per_patient, 1, 120, 'Minutes per patient') ??
    check(body.alert_ahead, 0, 20, 'The alert') ??
    check(body.opens_hours_before, 1, 20, 'Booking opens')
  if (err) return { error: err }
  return {
    enabled: body.enabled === true,
    sessions,
    closed_days: [...new Set(days as number[])].sort(),
    max_tokens: Number(body.max_tokens),
    minutes_per_patient: Number(body.minutes_per_patient),
    alert_ahead: Number(body.alert_ahead),
    opens_hours_before: Number(body.opens_hours_before),
    keywords,
  }
}

export function newDisplayToken(): string {
  return randomBytes(16).toString('base64url')
}

export async function loadQueueSettings(db: SupabaseClient, accountId: string): Promise<QueueSettings> {
  const { data } = await db.from('clinic_queue_settings').select('*').eq('account_id', accountId).maybeSingle()
  return normalizeQueueSettings((data as Record<string, unknown> | null) ?? null)
}

// ------------------------------------------------------------
// Time
// ------------------------------------------------------------

export interface IndiaNow {
  date: string
  day: number
  minutes: number
}

export function indiaNow(now = new Date()): IndiaNow {
  const d = new Date(now.getTime() + 5.5 * 3_600_000)
  return { date: d.toISOString().slice(0, 10), day: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() }
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export interface OpenSession {
  date: string
  session: QueueSession
  /** "Today evening (5 pm to 8 pm)" */
  label: string
  /** "Today evening", fits a WhatsApp button */
  short: string
}

function dayWord(offset: number, date: string): string {
  if (offset === 0) return 'Today'
  if (offset === 1) return 'Tomorrow'
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'long', timeZone: 'UTC' })
}

export function sessionLabel(date: string, session: QueueSession, now: IndiaNow): { label: string; short: string } {
  const offset = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${now.date}T00:00:00Z`)) / 86_400_000)
  const short = `${dayWord(offset, date)} ${session.name.toLowerCase()}`.slice(0, 20)
  return { short, label: `${short} (${clock(hm(session.start))} to ${clock(hm(session.end))})` }
}

/** Sessions a patient can book now: open for booking, not over, clinic not closed. */
export function openSessions(settings: QueueSettings, now: IndiaNow): OpenSession[] {
  const out: OpenSession[] = []
  for (let offset = 0; offset <= 1; offset++) {
    const date = addDays(now.date, offset)
    const day = (now.day + offset) % 7
    if (settings.closed_days.includes(day)) continue
    for (const s of settings.sessions) {
      const start = hm(s.start) + offset * 1440
      const end = hm(s.end) + offset * 1440
      if (now.minutes >= end) continue
      if (now.minutes < start - settings.opens_hours_before * 60) continue
      out.push({ date, session: s, ...sessionLabel(date, s, now) })
    }
  }
  return out
}

/** The session reception is most likely working on: running now, else the next one today. */
export function currentSession(settings: QueueSettings, now: IndiaNow): QueueSession {
  const today = settings.sessions
  return (
    today.find((s) => now.minutes >= hm(s.start) - 60 && now.minutes < hm(s.end) + 60) ??
    today.find((s) => now.minutes < hm(s.start)) ??
    today[today.length - 1]
  )
}

/** Estimated time (minutes of the day) for a patient with `ahead` patients before them. */
export function estimateMinutes(settings: QueueSettings, date: string, session: QueueSession, ahead: number, now: IndiaNow): number {
  const start = hm(session.start)
  const base = date === now.date && now.minutes > start ? now.minutes : start
  return Math.ceil((base + ahead * settings.minutes_per_patient) / 5) * 5
}

// ------------------------------------------------------------
// Queue order
// ------------------------------------------------------------

/** Who to call next: the first patient already at the clinic, else the first booked. */
export function nextToCall<T extends Pick<ClinicToken, 'status' | 'token_no'>>(tokens: T[]): T | null {
  const by = (s: TokenStatus) => tokens.filter((t) => t.status === s).sort((a, b) => a.token_no - b.token_no)[0] ?? null
  return by('arrived') ?? by('booked')
}

/** Patients still waiting, in the order they will be seen. */
export function waitingOrder<T extends Pick<ClinicToken, 'status' | 'token_no'>>(tokens: T[]): T[] {
  return tokens.filter((t) => WAITING.includes(t.status)).sort((a, b) => a.token_no - b.token_no)
}

// ------------------------------------------------------------
// Messages
// ------------------------------------------------------------

export const tokenReplyId = {
  book: (date: string, key: string) => `${TOKEN_REPLY_PREFIX}b:${date}:${key}`,
  cancel: (id: string) => `${TOKEN_REPLY_PREFIX}c:${id}`,
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseTokenReplyId(id: string | null | undefined): { action: 'book'; date: string; key: string } | { action: 'cancel'; tokenId: string } | null {
  if (!id?.startsWith(TOKEN_REPLY_PREFIX)) return null
  const [action, a, b] = id.slice(TOKEN_REPLY_PREFIX.length).split(':')
  if (action === 'b' && /^\d{4}-\d{2}-\d{2}$/.test(a ?? '') && /^[a-z0-9]{1,20}$/.test(b ?? '')) return { action: 'book', date: a, key: b }
  if (action === 'c' && UUID_RE.test(a ?? '')) return { action: 'cancel', tokenId: a }
  return null
}

function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] || 'there'
}

export function bookedText(args: { name: string | null; token: number; label: string; estimate: number; ahead: number; alertAhead: number; already: boolean }): string {
  const queue =
    args.ahead === 0 ? 'You are first in the queue' : `${args.ahead} ${args.ahead === 1 ? 'patient is' : 'patients are'} ahead of you`
  const lines = [
    args.already ? '🎟️ *You already have a token*' : '🎟️ *Token booked*',
    '',
    `Hi ${firstName(args.name)}, your token number is`,
    `*${args.token}*`,
    '',
    `📅 ${args.label}`,
    `⏰ Estimated time: about *${clock(args.estimate)}*`,
    `👥 ${queue}`,
  ]
  if (args.alertAhead > 0) {
    lines.push('', `We will message you when ${args.alertAhead} ${args.alertAhead === 1 ? 'patient is' : 'patients are'} ahead of you, so there is no need to come early.`)
  }
  return lines.join('\n')
}

export function closedText(settings: QueueSettings): string {
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  const closed = settings.closed_days.map((d) => days[d]).join(', ')
  return [
    '🕒 *Booking is not open right now*',
    '',
    'Consultation hours:',
    ...settings.sessions.map((s) => `• ${s.name}: ${clock(hm(s.start))} to ${clock(hm(s.end))}`),
    ...(closed ? [`• Closed on ${closed}`] : []),
    '',
    `Booking opens ${settings.opens_hours_before} hours before each session. Please send *${settings.keywords[0]}* again then.`,
  ].join('\n')
}

export function fullText(label: string): string {
  return ['😔 *All tokens are taken*', '', `Every token for ${label} has been booked.`, 'Please call the clinic, or book the next session.'].join('\n')
}

export function soonText(token: number, ahead: number): string {
  return ahead <= 0
    ? ['⏳ *You are next*', '', `Token *${token}*`, 'Please be at the clinic now.'].join('\n')
    : ['⏳ *Almost your turn*', '', `Token *${token}*`, `${ahead} ${ahead === 1 ? 'patient is' : 'patients are'} ahead of you.`, 'Please start coming to the clinic now.'].join('\n')
}

export function turnText(token: number): string {
  return ['🔔 *It is your turn*', '', `Token *${token}*`, 'Please go in to see the doctor now.'].join('\n')
}

export function notCancellableText(token: number, status: TokenStatus): string {
  const why =
    status === 'called'
      ? 'You have already been called in to see the doctor.'
      : status === 'done'
        ? 'Your consultation is already finished.'
        : 'This token is already closed.'
  return ['ℹ️ *Token cannot be cancelled*', '', `Token *${token}*`, why, 'Please speak to the reception if you need help.'].join('\n')
}

export function cancelledText(token: number, keyword: string): string {
  return ['❌ *Token cancelled*', '', `Your token *${token}* is cancelled.`, `Send *${keyword}* any time to book again.`].join('\n')
}

// ------------------------------------------------------------
// Server
// ------------------------------------------------------------

async function sendText(db: SupabaseClient, accountId: string, conversationId: string, text: string) {
  await sendMessageToConversation(db, accountId, { conversationId, messageType: 'text', contentText: text })
}

async function sendButtons(db: SupabaseClient, accountId: string, conversationId: string, payload: InteractiveButtonsPayload) {
  await sendMessageToConversation(db, accountId, { conversationId, messageType: 'interactive', interactivePayload: payload })
}

async function sessionTokens(db: SupabaseClient, accountId: string, date: string, key: string): Promise<ClinicToken[]> {
  const { data } = await db
    .from('clinic_tokens')
    .select(TOKEN_COLUMNS)
    .eq('account_id', accountId)
    .eq('session_date', date)
    .eq('session_key', key)
    .order('token_no')
  return (data ?? []) as ClinicToken[]
}

/** Patients before this token who have not been seen yet (plus the one with the doctor). */
export function aheadOf(tokens: Pick<ClinicToken, 'status' | 'token_no' | 'id'>[], tokenId: string): number {
  const mine = tokens.find((t) => t.id === tokenId)
  if (!mine) return 0
  const waitingBefore = waitingOrder(tokens).findIndex((t) => t.id === tokenId)
  if (mine.status === 'called') return 0
  // The patient with the doctor counts as ahead, unless that is this patient.
  const withDoctor = tokens.some((t) => t.status === 'called' && t.id !== tokenId) ? 1 : 0
  return Math.max(0, waitingBefore) + withDoctor
}

export interface TakeResult {
  token?: ClinicToken
  already?: boolean
  full?: boolean
}

/** Hands out the next number (or the patient's existing one). */
export async function takeToken(
  db: SupabaseClient,
  args: { accountId: string; date: string; key: string; max: number; contactId: string | null; conversationId: string | null; name: string | null; phone: string | null; source: 'whatsapp' | 'reception' },
): Promise<TakeResult> {
  const { data, error } = await db.rpc('take_clinic_token', {
    p_account: args.accountId,
    p_date: args.date,
    p_session: args.key,
    p_max: args.max,
    p_contact: args.contactId,
    p_conversation: args.conversationId,
    p_name: args.name,
    p_phone: args.phone,
    p_source: args.source,
  })
  if (error) throw new Error(error.message)
  const row = (Array.isArray(data) ? data[0] : data) as { id: string; token_no: number; already: boolean } | undefined
  if (!row) return { full: true }
  const { data: tok } = await db.from('clinic_tokens').select(TOKEN_COLUMNS).eq('id', row.id).maybeSingle()
  return { token: tok as ClinicToken, already: row.already }
}

/** The patient's live tokens from today on. */
async function activeTokensFor(db: SupabaseClient, accountId: string, contactId: string, today: string): Promise<ClinicToken[]> {
  const { data } = await db
    .from('clinic_tokens')
    .select(TOKEN_COLUMNS)
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .gte('session_date', today)
    .in('status', ['booked', 'arrived', 'called'])
    .order('session_date')
  return (data ?? []) as ClinicToken[]
}

/** The clinic's name for message headers: trade name, legal name, else the account name. */
async function clinicName(db: SupabaseClient, accountId: string): Promise<string> {
  const { data: inv } = await db.from('invoice_settings').select('trade_name, legal_name').eq('account_id', accountId).maybeSingle()
  const i = inv as { trade_name?: string | null; legal_name?: string | null } | null
  if (i?.trade_name || i?.legal_name) return (i.trade_name || i.legal_name)!
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

async function confirmBooking(db: SupabaseClient, settings: QueueSettings, token: ClinicToken, already: boolean, conversationId: string, name: string | null) {
  // Already called in: no queue to show, just tell them it is their turn.
  if (token.status === 'called') {
    await sendText(db, token.account_id, conversationId, turnText(token.token_no))
    return
  }
  const now = indiaNow()
  const session = settings.sessions.find((s) => s.key === token.session_key) ?? settings.sessions[0]
  const tokens = await sessionTokens(db, token.account_id, token.session_date, token.session_key)
  const ahead = aheadOf(tokens, token.id)
  const { label } = sessionLabel(token.session_date, session, now)
  const header = (await clinicName(db, token.account_id)).trim().slice(0, 60)
  await sendButtons(db, token.account_id, conversationId, {
    kind: 'buttons',
    ...(header ? { header } : {}),
    body: bookedText({
      name,
      token: token.token_no,
      label,
      estimate: estimateMinutes(settings, token.session_date, session, ahead, now),
      ahead,
      alertAhead: settings.alert_ahead,
      already,
    }),
    buttons: [{ id: tokenReplyId.cancel(token.id), title: 'Cancel token' }],
  })
}

/**
 * The patient typed the booking keyword. Books straight away when one
 * session is open, asks which session when there are several, and shows
 * their token when they already have one. Returns true when it answered.
 */
export async function dispatchInboundToQueue(args: { accountId: string; conversationId: string; contactId: string; text: string }): Promise<boolean> {
  if (!args.text.trim() || args.text.length > 40) return false
  const db = supabaseAdmin()
  try {
    const { data } = await db.from('clinic_queue_settings').select('*').eq('account_id', args.accountId).maybeSingle()
    if (!data) return false
    const settings = normalizeQueueSettings(data as Record<string, unknown>)
    if (!settings.enabled || !matchesKeyword(args.text, settings.keywords)) return false

    const now = indiaNow()
    const { data: contact } = await db.from('contacts').select('name, phone').eq('id', args.contactId).maybeSingle()
    const c = contact as { name?: string | null; phone?: string | null } | null

    const existing = await activeTokensFor(db, args.accountId, args.contactId, now.date)
    if (existing.length) {
      await confirmBooking(db, settings, existing[0], true, args.conversationId, c?.name ?? null)
      return true
    }

    const open = openSessions(settings, now)
    if (!open.length) {
      await sendText(db, args.accountId, args.conversationId, closedText(settings))
      return true
    }
    if (open.length === 1) {
      await book(db, settings, { ...args, date: open[0].date, key: open[0].session.key, name: c?.name ?? null, phone: c?.phone ?? null })
      return true
    }
    await sendButtons(db, args.accountId, args.conversationId, {
      kind: 'buttons',
      body: ['Which session would you like a token for?', '', ...open.slice(0, 3).map((o) => `• ${o.label}`)].join('\n'),
      buttons: open.slice(0, 3).map((o) => ({ id: tokenReplyId.book(o.date, o.session.key), title: o.short })),
    })
    return true
  } catch (err) {
    console.error('[tokens] booking reply failed:', err instanceof Error ? err.message : err)
    return false
  }
}

async function book(
  db: SupabaseClient,
  settings: QueueSettings,
  args: { accountId: string; conversationId: string; contactId: string; date: string; key: string; name: string | null; phone: string | null },
) {
  const now = indiaNow()
  const session = settings.sessions.find((s) => s.key === args.key)
  const still = openSessions(settings, now).some((o) => o.date === args.date && o.session.key === args.key)
  if (!session || !still) {
    await sendText(db, args.accountId, args.conversationId, closedText(settings))
    return
  }
  const res = await takeToken(db, {
    accountId: args.accountId,
    date: args.date,
    key: args.key,
    max: settings.max_tokens,
    contactId: args.contactId,
    conversationId: args.conversationId,
    name: args.name,
    phone: args.phone,
    source: 'whatsapp',
  })
  if (res.full || !res.token) {
    await sendText(db, args.accountId, args.conversationId, fullText(sessionLabel(args.date, session, now).label))
    return
  }
  await confirmBooking(db, settings, res.token, Boolean(res.already), args.conversationId, args.name)
}

/** A tap on a session or on Cancel token. Returns true when it answered. Never throws. */
export async function dispatchTokenTap(args: { accountId: string; conversationId: string; contactId: string; replyId: string | null }): Promise<boolean> {
  const reply = parseTokenReplyId(args.replyId)
  if (!reply) return false
  const db = supabaseAdmin()
  try {
    const settings = await loadQueueSettings(db, args.accountId)
    if (reply.action === 'book') {
      if (!settings.enabled) {
        await sendText(db, args.accountId, args.conversationId, 'Sorry, token booking is not available right now. Please call the clinic.')
        return true
      }
      const { data: contact } = await db.from('contacts').select('name, phone').eq('id', args.contactId).maybeSingle()
      const c = contact as { name?: string | null; phone?: string | null } | null
      await book(db, settings, { ...args, date: reply.date, key: reply.key, name: c?.name ?? null, phone: c?.phone ?? null })
      return true
    }
    const { data } = await db.from('clinic_tokens').select(TOKEN_COLUMNS).eq('id', reply.tokenId).eq('account_id', args.accountId).maybeSingle()
    const tok = data as ClinicToken | null
    if (!tok || tok.contact_id !== args.contactId) {
      await sendText(db, args.accountId, args.conversationId, 'Thank you! The clinic will get back to you.')
      return true
    }
    if (!['booked', 'arrived'].includes(tok.status)) {
      await sendText(db, args.accountId, args.conversationId, notCancellableText(tok.token_no, tok.status))
      return true
    }
    await db.from('clinic_tokens').update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('id', tok.id)
    await sendText(db, args.accountId, args.conversationId, cancelledText(tok.token_no, settings.keywords[0]))
    await sendQueueAlerts(db, args.accountId, tok.session_date, tok.session_key)
    return true
  } catch (err) {
    console.error('[tokens] tap failed:', err instanceof Error ? err.message : err)
    try {
      await sendText(db, args.accountId, args.conversationId, 'Thank you! The clinic will get back to you.')
    } catch {
      // nothing more we can do
    }
    return true
  }
}

/**
 * After the queue moved: tells patients who are now within the alert
 * distance (once each). Only today's session, only patients who booked
 * on WhatsApp. Never throws.
 */
export async function sendQueueAlerts(db: SupabaseClient, accountId: string, date: string, key: string): Promise<void> {
  try {
    if (date !== indiaNow().date) return
    const settings = await loadQueueSettings(db, accountId)
    if (settings.alert_ahead <= 0) return
    const tokens = await sessionTokens(db, accountId, date, key)
    for (const t of waitingOrder(tokens)) {
      const ahead = aheadOf(tokens, t.id)
      if (ahead > settings.alert_ahead) break
      if (t.soon_alerted_at || !t.conversation_id) continue
      const { data: claimed } = await db
        .from('clinic_tokens')
        .update({ soon_alerted_at: new Date().toISOString() })
        .eq('id', t.id)
        .is('soon_alerted_at', null)
        .select('id')
      if (!claimed?.length) continue
      try {
        await sendText(db, accountId, t.conversation_id, soonText(t.token_no, ahead))
      } catch (err) {
        console.error('[tokens] alert failed:', err instanceof Error ? err.message : err)
      }
    }
  } catch (err) {
    console.error('[tokens] alerts failed:', err instanceof Error ? err.message : err)
  }
}

/** Tells the patient it is their turn. Never throws. */
export async function sendTurnAlert(db: SupabaseClient, token: ClinicToken): Promise<void> {
  if (!token.conversation_id) return
  try {
    await sendText(db, token.account_id, token.conversation_id, turnText(token.token_no))
  } catch (err) {
    console.error('[tokens] turn alert failed:', err instanceof Error ? err.message : err)
  }
}
