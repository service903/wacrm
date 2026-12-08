// ============================================================
// Sending email through Resend (migration 077).
//
// Plain fetch to Resend's REST API, so no extra package. Mail goes out
// from the platform's verified sending address (EMAIL_FROM_ADDRESS)
// under the business's own name, with Reply-To set to the business so
// customer replies reach its normal inbox.
//
// Env:
//   RESEND_API_KEY      - secret, set in Vercel only
//   EMAIL_FROM_ADDRESS  - e.g. crm@mail.lglright.com (domain verified
//                         in Resend)
// ============================================================

export class EmailError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'EmailError'
    this.status = status
  }
}

export const MAX_SUBJECT = 200
export const MAX_BODY = 20_000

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
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${paragraphs.join('')}</div>`
}

export interface EmailAttachment {
  filename: string
  /** Base64 file content. */
  content: string
}

export interface OutgoingEmail {
  fromName: string
  to: string
  replyTo?: string | null
  subject: string
  text: string
  attachments?: EmailAttachment[]
}

/** Sends one email; returns Resend's id. Throws EmailError on any failure. */
export async function sendEmail(mail: OutgoingEmail): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY
  const fromAddress = process.env.EMAIL_FROM_ADDRESS
  if (!apiKey || !fromAddress) {
    throw new EmailError('Email is not set up yet for this CRM.', 503)
  }

  let res: Response
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: formatFrom(mail.fromName, fromAddress),
        to: [mail.to],
        reply_to: mail.replyTo || undefined,
        subject: mail.subject,
        text: mail.text,
        html: textToHtml(mail.text),
        attachments: mail.attachments?.length ? mail.attachments : undefined,
      }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new EmailError('Could not reach the email service. Try again.', 502)
  }

  const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string }
  if (!res.ok || !data.id) {
    const reason = typeof data.message === 'string' && data.message ? data.message : `HTTP ${res.status}`
    throw new EmailError(`Email not sent: ${reason}`, 502)
  }
  return data.id
}
