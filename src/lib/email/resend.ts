// ============================================================
// Resend: sending (migration 077) and receiving (migration 078).
//
// Plain fetch to Resend's REST API, so no extra package. Mail goes out
// under the business's own name from its CRM mailbox address at the
// mail domain verified in Resend.
//
// Env:
//   RESEND_API_KEY         - secret, set in Vercel only
//   EMAIL_FROM_ADDRESS     - e.g. crm@mail.lglright.com; its domain is
//                            the CRM mail domain
//   RESEND_WEBHOOK_SECRET  - whsec_..., signs the email.received webhook
// ============================================================

import { createHmac, timingSafeEqual } from 'node:crypto'

export class EmailError extends Error {
  readonly status: number
  /** Resend's own HTTP status, when the error came from Resend's answer. */
  readonly providerStatus: number | null
  constructor(message: string, status = 400, providerStatus: number | null = null) {
    super(message)
    this.name = 'EmailError'
    this.status = status
    this.providerStatus = providerStatus
  }
}

export const MAX_SUBJECT = 200
export const MAX_BODY = 50_000
export const MAX_RECIPIENTS = 50

const API = 'https://api.resend.com'

// Deliberately simple: one @, no spaces, a dot in the domain. Resend
// does the real check; this only catches typos before we call it.
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value)
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM_ADDRESS)
}

/**
 * `"Name" <address>`, with characters that could break the header or
 * inject another one removed from the display name.
 */
export function formatFrom(name: string, address: string): string {
  const clean = name.replace(/[\r\n"<>\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  return clean ? `"${clean}" <${address}>` : address
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** The typed plain text as simple HTML: escaped, paragraphs and line breaks kept. */
export function textToHtml(text: string): string {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.trim())
    .map((p) => {
      // Quoted lines ("> ...") from a reply are shown as a grey block.
      if (p.split('\n').every((l) => l.startsWith('>'))) {
        const inner = p
          .split('\n')
          .map((l) => escapeHtml(l.replace(/^>\s?/, '')))
          .join('<br>')
        return `<blockquote style="margin:0 0 14px;padding-left:10px;border-left:3px solid #d1d5db;color:#6b7280">${inner}</blockquote>`
      }
      return `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`
    })
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${paragraphs.join('')}</div>`
}

export interface EmailAttachment {
  filename: string
  /** Base64 file content. */
  content: string
}

export interface OutgoingEmail {
  fromName: string
  /** Defaults to EMAIL_FROM_ADDRESS. */
  fromAddress?: string
  to: string | string[]
  cc?: string[]
  bcc?: string[]
  replyTo?: string | null
  subject: string
  text: string
  /** Ready-made HTML (campaigns). Without it the text is turned into simple HTML. */
  html?: string
  attachments?: EmailAttachment[]
  /** Threading headers for replies (In-Reply-To, References). */
  headers?: Record<string, string>
}

function apiKey(): string {
  const key = process.env.RESEND_API_KEY
  if (!key || !process.env.EMAIL_FROM_ADDRESS) {
    throw new EmailError('Email is not set up yet for this CRM.', 503)
  }
  return key
}

function toPayload(mail: OutgoingEmail) {
  const fromAddress = mail.fromAddress || process.env.EMAIL_FROM_ADDRESS!
  return {
    from: formatFrom(mail.fromName, fromAddress),
    to: Array.isArray(mail.to) ? mail.to : [mail.to],
    cc: mail.cc?.length ? mail.cc : undefined,
    bcc: mail.bcc?.length ? mail.bcc : undefined,
    reply_to: mail.replyTo || undefined,
    subject: mail.subject,
    text: mail.text,
    html: mail.html ?? textToHtml(mail.text),
    attachments: mail.attachments?.length ? mail.attachments : undefined,
    headers: mail.headers && Object.keys(mail.headers).length ? mail.headers : undefined,
  }
}

async function post(path: string, body: unknown, idempotencyKey?: string): Promise<unknown> {
  const key = apiKey()
  let res: Response
  try {
    res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    throw new EmailError('Could not reach the email service. Try again.', 502)
  }
  const data = (await res.json().catch(() => ({}))) as { message?: string }
  if (!res.ok) {
    const reason = typeof data.message === 'string' && data.message ? data.message : `HTTP ${res.status}`
    throw new EmailError(`Email not sent: ${reason}`, 502, res.status)
  }
  return data
}

/** Sends one email; returns Resend's id. Throws EmailError on any failure. */
export async function sendEmail(mail: OutgoingEmail): Promise<string> {
  const data = (await post('/emails', toPayload(mail))) as { id?: string }
  if (!data.id) throw new EmailError('Email not sent: no id returned', 502)
  return data.id
}

/** Most emails Resend takes in one batch call. */
export const MAX_BATCH = 100

/**
 * Sends up to 100 emails in one call (no attachments); returns Resend's
 * ids in the same order. All or nothing: one bad email fails the call.
 * The same idempotency key within 24 hours never sends twice.
 */
export async function sendEmailBatch(mails: OutgoingEmail[], idempotencyKey?: string): Promise<string[]> {
  if (mails.length === 0) return []
  if (mails.length > MAX_BATCH) throw new EmailError(`At most ${MAX_BATCH} emails per batch.`, 400)
  const payload = mails.map((m) => {
    const p = toPayload(m)
    delete p.attachments
    return p
  })
  const data = (await post('/emails/batch', payload, idempotencyKey)) as { data?: { id?: string }[] }
  const ids = (data.data ?? []).map((d) => d.id ?? '')
  if (ids.length !== mails.length || ids.some((id) => !id)) {
    throw new EmailError('Email not sent: unexpected answer from the email service', 502)
  }
  return ids
}

// ------------------------------------------------------------
// Receiving
// ------------------------------------------------------------

export interface ReceivedAttachmentMeta {
  id: string
  filename: string
  content_type: string
  content_disposition?: string | null
  content_id?: string | null
  size?: number
  download_url?: string
}

export interface ReceivedEmail {
  id: string
  from: string
  to: string[]
  cc: string[]
  subject: string
  html: string | null
  text: string | null
  headers: Record<string, string>
  message_id: string | null
  created_at: string
  attachments: ReceivedAttachmentMeta[]
}

async function getJson<T>(path: string): Promise<T> {
  const key = apiKey()
  let res: Response
  try {
    res = await fetch(`${API}${path}`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new EmailError('Could not reach the email service.', 502)
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string }
    const why = typeof body.message === 'string' && body.message ? `: ${body.message.slice(0, 200)}` : ''
    throw new EmailError(`Email service error: HTTP ${res.status}${why}`, 502)
  }
  return (await res.json()) as T
}

/** Full content of a received email (the webhook carries only metadata). */
export async function getReceivedEmail(emailId: string): Promise<ReceivedEmail> {
  const raw = await getJson<Record<string, unknown>>(`/emails/receiving/${encodeURIComponent(emailId)}?html_format=cid`)
  const headers: Record<string, string> = {}
  if (raw.headers && typeof raw.headers === 'object') {
    for (const [k, v] of Object.entries(raw.headers as Record<string, unknown>)) {
      headers[k.toLowerCase()] = Array.isArray(v) ? v.join(' ') : String(v ?? '')
    }
  }
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : [])
  return {
    id: String(raw.id ?? emailId),
    from: headers.from || String(raw.from ?? ''),
    to: list(raw.to),
    cc: list(raw.cc),
    subject: String(raw.subject ?? ''),
    html: typeof raw.html === 'string' ? raw.html : null,
    text: typeof raw.text === 'string' ? raw.text : null,
    headers,
    message_id: typeof raw.message_id === 'string' ? raw.message_id : headers['message-id'] || null,
    created_at: String(raw.created_at ?? new Date().toISOString()),
    attachments: Array.isArray(raw.attachments) ? (raw.attachments as ReceivedAttachmentMeta[]) : [],
  }
}

/** A received email's attachments, each with a download link valid for an hour. */
export async function listReceivedAttachments(emailId: string): Promise<ReceivedAttachmentMeta[]> {
  const data = await getJson<{ data?: ReceivedAttachmentMeta[] }>(
    `/emails/receiving/${encodeURIComponent(emailId)}/attachments?limit=100`,
  )
  return data.data ?? []
}

// ------------------------------------------------------------
// Webhook signatures (Resend signs with Svix)
// ------------------------------------------------------------

const WEBHOOK_TOLERANCE_SECONDS = 5 * 60

/**
 * Checks a Resend webhook: HMAC-SHA256 of "id.timestamp.body" with the
 * base64 key after "whsec_", compared against every "v1,<sig>" in the
 * svix-signature header. Rejects timestamps more than 5 minutes off.
 */
export function verifyWebhookSignature(opts: {
  secret: string
  id: string | null
  timestamp: string | null
  signature: string | null
  body: string
  now?: number
}): boolean {
  const { secret, id, timestamp, signature, body } = opts
  if (!secret || !id || !timestamp || !signature) return false
  const ts = Number(timestamp)
  const now = Math.floor((opts.now ?? Date.now()) / 1000)
  if (!Number.isFinite(ts) || Math.abs(now - ts) > WEBHOOK_TOLERANCE_SECONDS) return false

  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest()

  for (const part of signature.split(' ')) {
    const [version, sig] = part.split(',', 2)
    if (version !== 'v1' || !sig) continue
    const given = Buffer.from(sig, 'base64')
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true
  }
  return false
}
