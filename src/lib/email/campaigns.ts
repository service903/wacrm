// ============================================================
// Email campaigns (migration 082): who gets a campaign, starting it,
// sending it in batches, and unsubscribe links.
//
// Sending: when a campaign starts, its audience is fixed into
// email_campaign_recipients (one row per address, unsubscribed ones
// left out). processCampaign then sends pending rows 100 at a time with
// Resend's batch call, holding a short lease on the campaign so the
// send route, the page and the cron job never send the same batch
// twice. Each batch carries an idempotency key made from its recipient
// ids, so a batch retried after a crash isn't delivered twice either.
// ============================================================

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { loadInvoiceSettings } from '@/lib/invoices/issue'
import { fetchAllInChunks, fetchAllPages } from '@/lib/supabase/paged-query'

import { renderCampaignEmail, safeColor, type BodyFormat, type SenderInfo } from './campaign-render'
import { mailboxAddress, mailDomain } from './mailbox'
import {
  EmailError,
  emailConfigured,
  isValidEmail,
  MAX_BATCH,
  sendEmail,
  sendEmailBatch,
  type OutgoingEmail,
} from './resend'
import { getOrCreateMailbox } from './store'

type Db = SupabaseClient

export class CampaignError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'CampaignError'
    this.status = status
  }
}

export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed', 'series'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]

export const CAMPAIGN_COLUMNS =
  'id, name, subject, preview_text, body, body_format, accent_color, audience, status, scheduled_at, started_at, finished_at, total_count, sent_count, failed_count, skipped_count, delivered_count, opened_count, clicked_count, bounced_count, complained_count, error, series_id, series_position, series_delay_days, created_by, sent_by, created_at, updated_at'

export interface Audience {
  type: 'all' | 'tags' | 'lists' | 'companies'
  tag_ids: string[]
  list_ids: string[]
  /** Only with type 'companies' (migration 136). */
  company_ids?: string[]
}

export interface CampaignRow {
  id: string
  name: string
  subject: string
  preview_text: string
  body: string
  body_format: BodyFormat
  accent_color: string
  audience: Audience
  status: CampaignStatus
  scheduled_at: string | null
  started_at: string | null
  finished_at: string | null
  total_count: number
  sent_count: number
  failed_count: number
  skipped_count: number
  delivered_count: number
  opened_count: number
  clicked_count: number
  bounced_count: number
  complained_count: number
  error: string | null
  /** Set on a series step (status 'series', migration 112). */
  series_id: string | null
  series_position: number | null
  series_delay_days: number | null
  created_by: string | null
  sent_by: string | null
  created_at: string
  updated_at: string
}

/** Most addresses one campaign goes to. */
export const MAX_RECIPIENTS = 50_000
/** Most test addresses per test send. */
export const MAX_TEST_RECIPIENTS = 5
const LEASE_SECONDS = 90
/** Resend allows about 2 calls a second by default. */
export const PAUSE_BETWEEN_BATCHES_MS = 600

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const uuidOrNull = (v: unknown): string | null => (typeof v === 'string' && UUID_RE.test(v) ? v : null)

// ------------------------------------------------------------
// Input
// ------------------------------------------------------------

function uuidList(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return [...new Set(v.map(uuidOrNull).filter((x): x is string => Boolean(x)))].slice(0, 200)
}

export function parseAudience(v: unknown): Audience {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const type = o.type === 'all' || o.type === 'tags' || o.type === 'lists' || o.type === 'companies' ? o.type : 'lists'
  return {
    type,
    tag_ids: uuidList(o.tag_ids),
    list_ids: uuidList(o.list_ids),
    ...(type === 'companies' ? { company_ids: uuidList(o.company_ids) } : {}),
  }
}

export interface CampaignInput {
  name?: string
  subject?: string
  preview_text?: string
  body?: string
  body_format?: BodyFormat
  accent_color?: string
  audience?: Audience
}

/** Longest body: pasted HTML designs can be large. */
export const MAX_BODY = 200_000

function text(v: unknown, max: number, label: string): string {
  if (typeof v !== 'string') throw new CampaignError(`${label} must be text.`)
  if (v.length > max) throw new CampaignError(`${label} is too long (at most ${max} characters).`)
  return v
}

/** The editable fields present in a request body, checked. */
export function parseCampaignInput(body: Record<string, unknown>): CampaignInput {
  const out: CampaignInput = {}
  if ('name' in body) out.name = text(body.name, 150, 'Name').trim()
  if ('subject' in body) out.subject = text(body.subject, 200, 'Subject').replace(/[\r\n]+/g, ' ')
  if ('preview_text' in body) out.preview_text = text(body.preview_text, 200, 'Preview text').replace(/[\r\n]+/g, ' ')
  if ('body' in body) out.body = text(body.body, MAX_BODY, 'Body')
  if ('body_format' in body) {
    if (body.body_format !== 'markup' && body.body_format !== 'html') throw new CampaignError('Unknown email format.')
    out.body_format = body.body_format
  }
  if ('accent_color' in body) {
    const c = text(body.accent_color, 7, 'Colour')
    if (!/^#[0-9a-fA-F]{6}$/.test(c)) throw new CampaignError('Colour must look like #033249.')
    out.accent_color = c
  }
  if ('audience' in body) out.audience = parseAudience(body.audience)
  return out
}

/** What still stops a campaign from being sent, or null when it's ready. */
export function readinessProblem(c: Pick<CampaignRow, 'subject' | 'body' | 'audience'>): string | null {
  if (!c.subject.trim()) return 'Add a subject.'
  if (!c.body.trim()) return 'Write the email.'
  const a = parseAudience(c.audience)
  if (a.type === 'tags' && a.tag_ids.length === 0) return 'Pick at least one tag.'
  if (a.type === 'lists' && a.list_ids.length === 0) return 'Pick at least one mailing list.'
  if (a.type === 'companies' && !a.company_ids?.length) return 'Pick at least one company.'
  return null
}

// ------------------------------------------------------------
// Links
// ------------------------------------------------------------

/** The CRM's public address, e.g. https://crm.lglright.com. */
export function siteBaseUrl(): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim()
  const base = process.env.NEXT_PUBLIC_SITE_URL?.trim() || (vercelHost ? `https://${vercelHost}` : '')
  return base ? base.replace(/\/+$/, '') : null
}

function unsubscribeSecret(): string {
  const secret =
    process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret) throw new CampaignError('Unsubscribe links are not set up for this CRM.', 503)
  return secret
}

function sign(recipientId: string, secret: string): string {
  return createHmac('sha256', `email-unsubscribe:${secret}`).update(recipientId).digest('base64url').slice(0, 22)
}

/** "<recipient id>.<signature>": proves the link came from us without a lookup table. */
export function unsubscribeToken(recipientId: string, secret = unsubscribeSecret()): string {
  return `${recipientId}.${sign(recipientId, secret)}`
}

/** The recipient id from a valid token, or null. "test" is the test-send token. */
export function verifyUnsubscribeToken(token: string, secret = unsubscribeSecret()): string | null {
  const [id, sig] = token.split('.', 2)
  if (!uuidOrNull(id) || !sig) return null
  const expected = Buffer.from(sign(id, secret))
  const given = Buffer.from(sig)
  return expected.length === given.length && timingSafeEqual(expected, given) ? id : null
}

export function unsubscribePageUrl(base: string, token: string): string {
  return `${base}/unsubscribe/${encodeURIComponent(token)}`
}

/** For the List-Unsubscribe header: Gmail and Yahoo POST here on one click. */
export function oneClickUrl(base: string, token: string): string {
  return `${base}/api/email/unsubscribe?t=${encodeURIComponent(token)}`
}

// ------------------------------------------------------------
// Sender
// ------------------------------------------------------------

export interface CampaignSender extends SenderInfo {
  fromName: string
  fromAddress: string
  replyTo: string
}

export async function loadSender(db: Db, accountId: string): Promise<CampaignSender> {
  const domain = mailDomain()
  if (!domain || !emailConfigured()) throw new CampaignError('Email is not set up yet for this CRM.', 503)
  const mailbox = await getOrCreateMailbox(db, accountId)
  const settings = await loadInvoiceSettings(db, accountId)
  let name = mailbox.display_name || settings?.tradeName || settings?.legalName || ''
  if (!name) {
    const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
    name = (data as { name?: string } | null)?.name ?? ''
  }
  const address = mailboxAddress(mailbox.local_part, domain)
  return {
    name,
    address: settings?.address ?? null,
    fromName: name,
    fromAddress: mailbox.from_address || address,
    // Bulk sends have no thread to come back to, so replies go to the
    // business's own From address (its real inbox) when one is set.
    replyTo: mailbox.from_address || address,
  }
}

// ------------------------------------------------------------
// Audience
// ------------------------------------------------------------

export interface AudienceMember {
  email: string
  name: string
  contact_id: string | null
  company?: string | null
}

interface ContactRow {
  id: string
  name: string | null
  email: string | null
  company: string | null
}

/** Deduplicated, valid addresses; the first time an address is seen wins. */
export function dedupeMembers(members: AudienceMember[]): AudienceMember[] {
  const seen = new Map<string, AudienceMember>()
  for (const m of members) {
    const email = (m.email ?? '').trim().toLowerCase()
    if (!email || !isValidEmail(email) || seen.has(email)) continue
    seen.set(email, { ...m, email, name: (m.name ?? '').trim() })
  }
  return [...seen.values()]
}

async function contactsWithEmail(db: Db, accountId: string, ids?: string[]): Promise<AudienceMember[]> {
  const rows = ids
    ? await fetchAllInChunks<ContactRow, string>(ids, (slice, from, to) =>
        db
          .from('contacts')
          .select('id, name, email, company')
          .eq('account_id', accountId)
          .in('id', slice)
          .not('email', 'is', null)
          .order('id')
          .range(from, to),
      )
    : await fetchAllPages<ContactRow>((from, to) =>
        db
          .from('contacts')
          .select('id, name, email, company')
          .eq('account_id', accountId)
          .not('email', 'is', null)
          .order('id')
          .range(from, to),
      )
  return rows.map((c) => ({ email: c.email ?? '', name: c.name ?? '', contact_id: c.id, company: c.company }))
}

/** Everyone the audience covers, before unsubscribes are taken out. */
export async function resolveAudience(db: Db, accountId: string, audience: Audience): Promise<AudienceMember[]> {
  if (audience.type === 'all') return dedupeMembers(await contactsWithEmail(db, accountId))

  if (audience.type === 'tags') {
    const { data: tags } = await db.from('tags').select('id').eq('account_id', accountId).in('id', audience.tag_ids)
    const tagIds = ((tags as { id: string }[] | null) ?? []).map((t) => t.id)
    if (tagIds.length === 0) return []
    const links = await fetchAllInChunks<{ contact_id: string }, string>(tagIds, (slice, from, to) =>
      db.from('contact_tags').select('contact_id').in('tag_id', slice).order('id').range(from, to),
    )
    const ids = [...new Set(links.map((l) => l.contact_id))]
    return ids.length ? dedupeMembers(await contactsWithEmail(db, accountId, ids)) : []
  }

  if (audience.type === 'companies') {
    const ids = audience.company_ids ?? []
    if (ids.length === 0) return []
    const [companies, people] = await Promise.all([
      fetchAllInChunks<{ name: string; email: string }, string>(ids, (slice, from, to) =>
        db.from('companies').select('name, email').eq('account_id', accountId).in('id', slice).not('email', 'is', null).order('id').range(from, to),
      ),
      fetchAllInChunks<ContactRow, string>(ids, (slice, from, to) =>
        db
          .from('contacts')
          .select('id, name, email, company')
          .eq('account_id', accountId)
          .in('company_id', slice)
          .not('email', 'is', null)
          .order('id')
          .range(from, to),
      ),
    ])
    // People first, so a shared address is greeted by the person's name.
    return dedupeMembers([
      ...people.map((c) => ({ email: c.email ?? '', name: c.name ?? '', contact_id: c.id, company: c.company })),
      ...companies.map((c) => ({ email: c.email, name: c.name, contact_id: null, company: c.name })),
    ])
  }

  const { data: lists } = await db.from('email_lists').select('id').eq('account_id', accountId).in('id', audience.list_ids)
  const listIds = ((lists as { id: string }[] | null) ?? []).map((l) => l.id)
  if (listIds.length === 0) return []
  const members = await fetchAllInChunks<AudienceMember, string>(listIds, (slice, from, to) =>
    db
      .from('email_list_members')
      .select('email, name, contact_id')
      .eq('account_id', accountId)
      .in('list_id', slice)
      .order('id')
      .range(from, to),
  )
  return dedupeMembers(members)
}

/** Of these addresses, the ones that unsubscribed from this business. */
export async function unsubscribedOf(db: Db, accountId: string, emails: string[]): Promise<Set<string>> {
  if (emails.length === 0) return new Set()
  const rows = await fetchAllInChunks<{ email: string }, string>(emails, (slice, from, to) =>
    db.from('email_unsubscribes').select('email').eq('account_id', accountId).in('email', slice).order('email').range(from, to),
  )
  return new Set(rows.map((r) => r.email))
}

/** Counts for the editor: how many it would go to right now. */
export async function audienceSummary(
  db: Db,
  accountId: string,
  audience: Audience,
): Promise<{ total: number; unsubscribed: number }> {
  const members = await resolveAudience(db, accountId, audience)
  const unsub = await unsubscribedOf(db, accountId, members.map((m) => m.email))
  return { total: members.length - unsub.size, unsubscribed: unsub.size }
}

// ------------------------------------------------------------
// Starting
// ------------------------------------------------------------

async function loadCampaign(db: Db, accountId: string, id: string): Promise<CampaignRow> {
  const { data } = await db.from('email_campaigns').select(CAMPAIGN_COLUMNS).eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) throw new CampaignError('Campaign not found.', 404)
  return data as CampaignRow
}

/**
 * Sends now (scheduledAt null or past) or schedules for later. A
 * campaign that starts now has its recipients fixed straight away.
 */
export async function sendOrSchedule(
  db: Db,
  opts: { accountId: string; userId: string; campaignId: string; scheduledAt: string | null },
): Promise<CampaignRow> {
  const c = await loadCampaign(db, opts.accountId, opts.campaignId)
  if (c.status !== 'draft' && c.status !== 'scheduled') {
    throw new CampaignError('This campaign has already been sent.', 409)
  }
  const problem = readinessProblem(c)
  if (problem) throw new CampaignError(problem)
  if (!siteBaseUrl()) {
    throw new CampaignError('Set NEXT_PUBLIC_SITE_URL so emails can carry an unsubscribe link.', 503)
  }
  unsubscribeSecret()
  await loadSender(db, opts.accountId)

  const when = opts.scheduledAt ? new Date(opts.scheduledAt) : null
  if (when && Number.isNaN(when.getTime())) throw new CampaignError('Pick a valid date and time.')
  if (when && when.getTime() > Date.now() + 60_000) {
    if (when.getTime() > Date.now() + 365 * 86_400_000) throw new CampaignError('Schedule within the next year.')
    const { data, error } = await db
      .from('email_campaigns')
      .update({ status: 'scheduled', scheduled_at: when.toISOString(), sent_by: opts.userId, error: null, updated_at: new Date().toISOString() })
      .eq('id', c.id)
      .in('status', ['draft', 'scheduled'])
      .select(CAMPAIGN_COLUMNS)
      .maybeSingle()
    if (error) throw error
    if (!data) throw new CampaignError('This campaign has already been sent.', 409)
    return data as CampaignRow
  }

  await startCampaign(db, c, opts.userId)
  return loadCampaign(db, opts.accountId, c.id)
}

/**
 * Moves a draft or scheduled campaign to "sending" and fixes its
 * recipients. Only one caller wins the move; the others do nothing.
 */
export async function startCampaign(db: Db, c: CampaignRow, userId: string | null): Promise<boolean> {
  const now = new Date().toISOString()
  const { data: claimed, error: claimError } = await db
    .from('email_campaigns')
    .update({
      status: 'sending',
      started_at: now,
      scheduled_at: c.scheduled_at ?? now,
      sent_by: userId ?? c.sent_by,
      error: null,
      updated_at: now,
    })
    .eq('id', c.id)
    .in('status', ['draft', 'scheduled'])
    .select('id, account_id')
    .maybeSingle()
  if (claimError) throw claimError
  if (!claimed) return false
  const accountId = (claimed as { account_id: string }).account_id

  const fail = async (message: string) => {
    await db
      .from('email_campaigns')
      .update({ status: 'failed', error: message, finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', c.id)
  }

  try {
    const members = await resolveAudience(db, accountId, parseAudience(c.audience))
    const unsub = await unsubscribedOf(db, accountId, members.map((m) => m.email))
    const toSend = members.filter((m) => !unsub.has(m.email))
    if (toSend.length === 0) {
      await fail('No one to send to: the audience has no email addresses that can be mailed.')
      return true
    }
    if (toSend.length > MAX_RECIPIENTS) {
      await fail(`This audience has ${toSend.length} addresses; one campaign can go to at most ${MAX_RECIPIENTS}.`)
      return true
    }

    for (let i = 0; i < toSend.length; i += 500) {
      const rows = toSend.slice(i, i + 500).map((m) => ({
        account_id: accountId,
        campaign_id: c.id,
        email: m.email,
        name: m.name.slice(0, 200),
        contact_id: m.contact_id,
      }))
      const { error } = await db
        .from('email_campaign_recipients')
        .upsert(rows, { onConflict: 'campaign_id,email', ignoreDuplicates: true })
      if (error) throw error
    }

    await db
      .from('email_campaigns')
      .update({ total_count: toSend.length, skipped_count: unsub.size, updated_at: new Date().toISOString() })
      .eq('id', c.id)
    return true
  } catch (err) {
    console.error('[campaigns] start failed:', err)
    await fail(`Could not prepare the recipients: ${err instanceof Error ? err.message : 'unknown error'}`)
    return true
  }
}

/** Takes a scheduled campaign back to draft. */
export async function unscheduleCampaign(db: Db, accountId: string, id: string): Promise<CampaignRow> {
  const { data, error } = await db
    .from('email_campaigns')
    .update({ status: 'draft', scheduled_at: null, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('status', 'scheduled')
    .select(CAMPAIGN_COLUMNS)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new CampaignError('Only a scheduled campaign can be taken back.', 409)
  return data as CampaignRow
}

/** Stops a campaign that is sending; emails already sent stay sent. */
export async function stopCampaign(db: Db, accountId: string, id: string): Promise<CampaignRow> {
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('email_campaigns')
    .update({ status: 'cancelled', finished_at: now, processing_until: null, updated_at: now })
    .eq('id', id)
    .eq('account_id', accountId)
    .eq('status', 'sending')
    .select(CAMPAIGN_COLUMNS)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new CampaignError('Only a campaign that is sending can be stopped.', 409)
  return data as CampaignRow
}

// ------------------------------------------------------------
// Sending
// ------------------------------------------------------------

interface RecipientRow {
  id: string
  account_id: string
  campaign_id: string
  email: string
  name: string
  contact_id: string | null
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function takeLease(db: Db, id: string): Promise<CampaignRow & { account_id: string } | null> {
  const now = new Date()
  const until = new Date(now.getTime() + LEASE_SECONDS * 1000).toISOString()
  const { data } = await db
    .from('email_campaigns')
    .update({ processing_until: until })
    .eq('id', id)
    .eq('status', 'sending')
    .or(`processing_until.is.null,processing_until.lt.${now.toISOString()}`)
    .select(`${CAMPAIGN_COLUMNS}, account_id`)
    .maybeSingle()
  return (data as (CampaignRow & { account_id: string }) | null) ?? null
}

/** Renews the lease; false once the campaign was stopped. */
async function renewLease(db: Db, id: string): Promise<boolean> {
  const until = new Date(Date.now() + LEASE_SECONDS * 1000).toISOString()
  const { data } = await db
    .from('email_campaigns')
    .update({ processing_until: until })
    .eq('id', id)
    .eq('status', 'sending')
    .select('id')
    .maybeSingle()
  return Boolean(data)
}

export function batchKey(campaignId: string, ids: string[]): string {
  return `campaign-${campaignId}-${createHash('sha256').update(ids.join(',')).digest('hex').slice(0, 32)}`
}

export interface ProcessResult {
  sent: number
  failed: number
  skipped: number
  done: boolean
}

/**
 * Sends pending recipients of a "sending" campaign until none are left
 * or the time is up. Returns quietly when someone else holds the lease.
 */
export async function processCampaign(db: Db, campaignId: string, budgetMs = 40_000): Promise<ProcessResult> {
  const result: ProcessResult = { sent: 0, failed: 0, skipped: 0, done: false }
  const c = await takeLease(db, campaignId)
  if (!c) return result
  const deadline = Date.now() + budgetMs
  const base = siteBaseUrl()

  try {
    if (!base) throw new CampaignError('Set NEXT_PUBLIC_SITE_URL so emails can carry an unsubscribe link.', 503)
    const sender = await loadSender(db, c.account_id)
    const secret = unsubscribeSecret()

    while (Date.now() < deadline) {
      const { data: pendingData, error } = await db
        .from('email_campaign_recipients')
        .select('id, account_id, campaign_id, email, name, contact_id')
        .eq('campaign_id', c.id)
        .eq('status', 'pending')
        .order('created_at')
        .order('id')
        .limit(MAX_BATCH)
      if (error) throw error
      const pending = (pendingData as RecipientRow[] | null) ?? []

      if (pending.length === 0) {
        const now = new Date().toISOString()
        await db
          .from('email_campaigns')
          .update({ status: 'sent', finished_at: now, processing_until: null, error: null, updated_at: now })
          .eq('id', c.id)
          .eq('status', 'sending')
        result.done = true
        return result
      }

      // Someone may have unsubscribed since the campaign started.
      const unsub = await unsubscribedOf(db, c.account_id, pending.map((p) => p.email))
      const skip = pending.filter((p) => unsub.has(p.email))
      const batch = pending.filter((p) => !unsub.has(p.email))
      if (skip.length) {
        await db.from('email_campaign_recipients').update({ status: 'skipped', error: 'Unsubscribed' }).in('id', skip.map((s) => s.id))
      }

      // Contact company for {company}.
      const contactIds = batch.map((b) => b.contact_id).filter((x): x is string => Boolean(x))
      const companies = new Map<string, string | null>()
      if (contactIds.length) {
        const { data: cs } = await db.from('contacts').select('id, company').in('id', contactIds)
        for (const row of (cs as { id: string; company: string | null }[] | null) ?? []) companies.set(row.id, row.company)
      }

      const mails: OutgoingEmail[] = batch.map((r) => {
        const token = unsubscribeToken(r.id, secret)
        const rendered = renderCampaignEmail({
          subject: c.subject,
          previewText: c.preview_text,
          body: c.body,
          bodyFormat: c.body_format,
          accentColor: safeColor(c.accent_color),
          sender,
          recipient: { name: r.name, email: r.email, company: r.contact_id ? companies.get(r.contact_id) : null },
          unsubscribeUrl: unsubscribePageUrl(base, token),
        })
        return {
          fromName: sender.fromName,
          fromAddress: sender.fromAddress,
          to: r.email,
          replyTo: sender.replyTo,
          subject: rendered.subject,
          text: rendered.text,
          html: rendered.html,
          headers: {
            'List-Unsubscribe': `<${oneClickUrl(base, token)}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        }
      })

      const outcomes = await sendBatchWithFallback(mails, batchKey(c.id, batch.map((b) => b.id)))
      if (outcomes === 'retry_later') {
        await db
          .from('email_campaigns')
          .update({ error: 'The email service is busy; sending continues in a few minutes.' })
          .eq('id', c.id)
        if (skip.length) await db.rpc('email_campaign_add_counts', { p_campaign_id: c.id, p_sent: 0, p_failed: 0, p_skipped: skip.length })
        result.skipped += skip.length
        return result
      }

      const now = new Date().toISOString()
      const rows = batch.map((r, i) => {
        const o = outcomes[i]
        return {
          id: r.id,
          account_id: r.account_id,
          campaign_id: r.campaign_id,
          email: r.email,
          name: r.name,
          contact_id: r.contact_id,
          status: o.id ? 'sent' : 'failed',
          provider_id: o.id,
          error: o.error,
          sent_at: o.id ? now : null,
        }
      })
      if (rows.length) {
        const { error: saveError } = await db.from('email_campaign_recipients').upsert(rows, { onConflict: 'id' })
        if (saveError) throw saveError
      }
      const sent = rows.filter((r) => r.status === 'sent').length
      const failed = rows.length - sent
      await db.rpc('email_campaign_add_counts', { p_campaign_id: c.id, p_sent: sent, p_failed: failed, p_skipped: skip.length })
      result.sent += sent
      result.failed += failed
      result.skipped += skip.length

      if (!(await renewLease(db, c.id))) return result // stopped
      await sleep(PAUSE_BETWEEN_BATCHES_MS)
    }
    return result
  } catch (err) {
    console.error('[campaigns] sending failed:', err)
    await db
      .from('email_campaigns')
      .update({ error: err instanceof Error ? err.message : 'Sending failed.' })
      .eq('id', c.id)
    return result
  } finally {
    if (!result.done) await db.from('email_campaigns').update({ processing_until: null }).eq('id', c.id).eq('status', 'sending')
  }
}

export type Outcome = { id: string | null; error: string | null }

/**
 * One batch call; if Resend refuses the batch as a whole (a bad address
 * fails all 100), each email is tried alone so one bad address doesn't
 * cost the others. Busy or down: 'retry_later', nothing marked.
 */
export async function sendBatchWithFallback(mails: OutgoingEmail[], key: string): Promise<Outcome[] | 'retry_later'> {
  if (mails.length === 0) return []
  try {
    const ids = await sendEmailBatch(mails, key)
    return ids.map((id) => ({ id, error: null }))
  } catch (err) {
    const status = err instanceof EmailError ? err.providerStatus : null
    if (status === null || status === 429 || status >= 500) return 'retry_later'
  }
  const out: Outcome[] = []
  for (const m of mails) {
    try {
      out.push({ id: await sendEmail(m), error: null })
    } catch (err) {
      const status = err instanceof EmailError ? err.providerStatus : null
      if (status === null || status === 429 || status >= 500) return 'retry_later'
      out.push({ id: null, error: err instanceof Error ? err.message.slice(0, 300) : 'Not sent' })
    }
    await sleep(PAUSE_BETWEEN_BATCHES_MS)
  }
  return out
}

/**
 * For the cron job: starts scheduled campaigns that are due, then keeps
 * every sending campaign going. Returns how many emails went out.
 */
export async function runDueCampaigns(db: Db, budgetMs = 45_000): Promise<number> {
  const deadline = Date.now() + budgetMs
  const { data: due } = await db
    .from('email_campaigns')
    .select(CAMPAIGN_COLUMNS)
    .eq('status', 'scheduled')
    .lte('scheduled_at', new Date().toISOString())
    .order('scheduled_at')
    .limit(10)
  for (const c of (due as CampaignRow[] | null) ?? []) {
    await startCampaign(db, c, null)
  }

  const { data: sending } = await db
    .from('email_campaigns')
    .select('id')
    .eq('status', 'sending')
    .order('started_at')
    .limit(10)
  let sent = 0
  for (const row of (sending as { id: string }[] | null) ?? []) {
    const left = deadline - Date.now()
    if (left < 5_000) break
    sent += (await processCampaign(db, row.id, left)).sent
  }
  return sent
}

// ------------------------------------------------------------
// Unsubscribing
// ------------------------------------------------------------

// Emails sent by an automation have no campaign, so their link names
// the contact: "c_<contact id>.<signature>".
const CONTACT_PREFIX = 'c_'

export function contactUnsubscribeToken(contactId: string, secret = unsubscribeSecret()): string {
  return `${CONTACT_PREFIX}${contactId}.${sign(`contact:${contactId}`, secret)}`
}

export function verifyContactToken(token: string, secret = unsubscribeSecret()): string | null {
  if (!token.startsWith(CONTACT_PREFIX)) return null
  const [id, sig] = token.slice(CONTACT_PREFIX.length).split('.', 2)
  if (!uuidOrNull(id) || !sig) return null
  const expected = Buffer.from(sign(`contact:${id}`, secret))
  const given = Buffer.from(sig)
  return expected.length === given.length && timingSafeEqual(expected, given) ? id : null
}

/** Who a token belongs to, for the unsubscribe page. */
export async function recipientForToken(
  db: Db,
  token: string,
): Promise<{ id: string; account_id: string; campaign_id: string | null; email: string } | null> {
  if (token.startsWith(CONTACT_PREFIX)) {
    let contactId: string | null
    try {
      contactId = verifyContactToken(token)
    } catch {
      return null
    }
    if (!contactId) return null
    const { data } = await db.from('contacts').select('id, account_id, email').eq('id', contactId).maybeSingle()
    const c = data as { id: string; account_id: string; email: string | null } | null
    return c?.email ? { id: c.id, account_id: c.account_id, campaign_id: null, email: c.email.trim().toLowerCase() } : null
  }
  let id: string | null
  try {
    id = verifyUnsubscribeToken(token)
  } catch {
    return null
  }
  if (!id) return null
  const { data } = await db
    .from('email_campaign_recipients')
    .select('id, account_id, campaign_id, email')
    .eq('id', id)
    .maybeSingle()
  return (data as { id: string; account_id: string; campaign_id: string; email: string } | null) ?? null
}

export async function unsubscribe(
  db: Db,
  r: { account_id: string; email: string; campaign_id: string | null },
  source: 'link' | 'one_click' | 'manual',
): Promise<void> {
  const { error } = await db
    .from('email_unsubscribes')
    .upsert(
      { account_id: r.account_id, email: r.email.toLowerCase(), campaign_id: r.campaign_id, source },
      { onConflict: 'account_id,email', ignoreDuplicates: true },
    )
  if (error) throw error
}

/** Business name for the unsubscribe page. */
export async function businessNameFor(db: Db, accountId: string): Promise<string> {
  const { data: mb } = await db.from('email_mailboxes').select('display_name').eq('account_id', accountId).maybeSingle()
  const name = (mb as { display_name?: string } | null)?.display_name
  if (name) return name
  const { data } = await db.from('accounts').select('name').eq('id', accountId).maybeSingle()
  return (data as { name?: string } | null)?.name ?? ''
}

/** Test send: up to 5 addresses, subject marked [Test], a dummy unsubscribe link. */
export async function sendTestEmail(
  db: Db,
  opts: { accountId: string; campaign: CampaignRow; to: string[]; sample: { name: string; email: string } },
): Promise<void> {
  const base = siteBaseUrl() ?? ''
  const sender = await loadSender(db, opts.accountId)
  const rendered = renderCampaignEmail({
    subject: opts.campaign.subject || '(no subject)',
    previewText: opts.campaign.preview_text,
    body: opts.campaign.body,
    bodyFormat: opts.campaign.body_format,
    accentColor: opts.campaign.accent_color,
    sender,
    recipient: { name: opts.sample.name, email: opts.sample.email },
    unsubscribeUrl: `${base}/unsubscribe/test`,
  })
  await sendEmail({
    fromName: sender.fromName,
    fromAddress: sender.fromAddress,
    to: opts.to,
    replyTo: sender.replyTo,
    subject: `[Test] ${rendered.subject}`,
    text: rendered.text,
    html: rendered.html,
  })
}
