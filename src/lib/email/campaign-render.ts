// ============================================================
// Email campaign rendering (migration 082). Pure functions, no I/O,
// so the editor's live preview and the sender produce the same email.
//
// The body is written in a small, friendly markup:
//   # Big heading            ## Smaller heading
//   **bold**                 [link text](https://...)
//   - bullet item            ---  (a divider line)
//   [button: Book a demo](https://...)     on its own line
//   ![picture](https://.../image.png)      on its own line
//   {first_name|there}       personal fields, with an optional fallback
// Blank lines separate paragraphs; a single line break is kept.
//
// Or the body is a finished HTML email pasted in (bodyFormat 'html'),
// sent as it is: personal fields are filled, {unsubscribe_url} becomes
// the real link, and when the design has no such link a small
// unsubscribe footer is added, so no campaign goes out without one.
// ============================================================

import { htmlToText } from './mailbox'

export const PERSONAL_FIELDS = ['first_name', 'name', 'email', 'company'] as const
export type PersonalField = (typeof PERSONAL_FIELDS)[number]

export interface RecipientVars {
  name?: string | null
  email?: string | null
  company?: string | null
}

export interface SenderInfo {
  /** Business name shown in the header and footer. */
  name: string
  /** Postal address for the footer (marketing email should carry one). */
  address?: string | null
}

export type BodyFormat = 'markup' | 'html'

export interface RenderInput {
  subject: string
  previewText?: string
  body: string
  /** 'markup' (default): the editor's simple formatting. 'html': a pasted design. */
  bodyFormat?: BodyFormat
  accentColor?: string
  sender: SenderInfo
  recipient: RecipientVars
  /** Link for the footer's "Unsubscribe". */
  unsubscribeUrl: string
}

export interface RenderedEmail {
  subject: string
  html: string
  text: string
}

export const DEFAULT_ACCENT = '#0b3954'

/** Where a pasted HTML design wants the unsubscribe link. */
export const UNSUBSCRIBE_PLACEHOLDER = '{unsubscribe_url}'

/** Gmail cuts off emails bigger than about 102 KB with "[Message clipped]". */
export const GMAIL_CLIP_BYTES = 102 * 1024

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function safeColor(value: string | null | undefined): string {
  return value && /^#[0-9a-fA-F]{6}$/.test(value) ? value : DEFAULT_ACCENT
}

/** Only web and mail links; anything else (javascript:, data:) becomes '#'. */
export function safeUrl(url: string): string {
  const u = url.trim()
  return /^(https?:\/\/|mailto:)/i.test(u) ? u : '#'
}

function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? ''
}

function fieldValue(field: string, r: RecipientVars): string | null {
  switch (field) {
    case 'first_name':
      return firstName(r.name)
    case 'name':
      return (r.name ?? '').trim()
    case 'email':
      return (r.email ?? '').trim()
    case 'company':
      return (r.company ?? '').trim()
    default:
      return null
  }
}

const FIELD_RE = /\{\s*([a-z_]+)\s*(?:\|([^{}]*))?\}/g

/**
 * Fills {first_name}, {name|friend} and so on. Unknown names are left as
 * typed. `escape` is applied to the filled-in value only.
 */
export function personalize(text: string, r: RecipientVars, escape: (s: string) => string = (s) => s): string {
  return text.replace(FIELD_RE, (whole, field: string, fallback?: string) => {
    const value = fieldValue(field, r)
    if (value === null) return whole
    // The fallback was typed into the same text, so it is already in
    // that text's form (escaped in HTML); only the filled-in value isn't.
    return value ? escape(value) : (fallback ?? '').trim()
  })
}

/** Inline markup on already-escaped text: **bold** and [text](url). */
function inline(escaped: string, accent: string): string {
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
      const href = escapeHtml(safeUrl(url.replace(/&amp;/g, '&')))
      return `<a href="${href}" style="color:${accent};text-decoration:underline">${label}</a>`
    })
}

const P_STYLE = 'margin:0 0 16px;font-size:16px;line-height:1.6;color:#1f2937'

/** The body markup as HTML blocks (personal fields still unfilled). */
export function bodyToHtml(body: string, accentColor?: string): string {
  const accent = safeColor(accentColor)
  const blocks = body.replace(/\r\n/g, '\n').split(/\n{2,}/)
  const out: string[] = []

  for (const raw of blocks) {
    const block = raw.replace(/^\n+|\n+$/g, '')
    if (!block.trim()) continue
    const lines = block.split('\n')

    // Single-line blocks with their own meaning.
    if (lines.length === 1) {
      const line = lines[0].trim()
      if (/^-{3,}$/.test(line)) {
        out.push('<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">')
        continue
      }
      const button = line.match(/^\[button:\s*([^\]]+)\]\(([^)\s]+)\)$/i)
      if (button) {
        const href = escapeHtml(safeUrl(button[2]))
        out.push(
          `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px"><tr><td style="border-radius:8px;background:${accent}">` +
            `<a href="${href}" style="display:inline-block;padding:12px 24px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(button[1].trim())}</a>` +
            `</td></tr></table>`,
        )
        continue
      }
      const image = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/)
      if (image) {
        const src = safeUrl(image[2])
        if (src !== '#' && !src.startsWith('mailto:')) {
          out.push(
            `<img src="${escapeHtml(src)}" alt="${escapeHtml(image[1])}" width="536" style="display:block;width:100%;max-width:536px;height:auto;border:0;border-radius:8px;margin:0 0 20px">`,
          )
          continue
        }
      }
      const heading = line.match(/^(#{1,2})\s+(.+)$/)
      if (heading) {
        const big = heading[1].length === 1
        const style = big
          ? 'margin:0 0 20px;font-size:28px;line-height:1.25;font-weight:bold;color:#0f172a'
          : 'margin:0 0 14px;font-size:20px;line-height:1.3;font-weight:bold;color:#0f172a'
        out.push(`<${big ? 'h1' : 'h2'} style="${style}">${inline(escapeHtml(heading[2].trim()), accent)}</${big ? 'h1' : 'h2'}>`)
        continue
      }
    }

    // A list: every line starts with "- " or "* ".
    if (lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      const items = lines
        .map((l) => `<li style="margin:0 0 6px">${inline(escapeHtml(l.replace(/^\s*[-*]\s+/, '')), accent)}</li>`)
        .join('')
      out.push(`<ul style="${P_STYLE};padding-left:22px">${items}</ul>`)
      continue
    }

    out.push(`<p style="${P_STYLE}">${lines.map((l) => inline(escapeHtml(l), accent)).join('<br>')}</p>`)
  }
  return out.join('\n')
}

/** Plain-text version of the body markup, for mail apps that don't show HTML. */
export function bodyToText(body: string): string {
  return body
    .replace(/\r\n/g, '\n')
    .replace(/^\[button:\s*([^\]]+)\]\(([^)\s]+)\)$/gim, '$1: $2')
    .replace(/^!\[([^\]]*)\]\(([^)\s]+)\)$/gm, (_m, alt: string) => (alt ? `[${alt}]` : ''))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^#{1,2}\s+/gm, '')
    .trim()
}

/** Does this pasted HTML place the unsubscribe link itself? */
export function hasUnsubscribePlaceholder(html: string): boolean {
  return /\{\s*unsubscribe_url\s*\}/.test(html)
}

/** Inserts `snippet` right after <body ...>, or at the start when there is none. */
function afterBodyOpen(html: string, snippet: string): string {
  const m = html.match(/<body\b[^>]*>/i)
  if (!m || m.index === undefined) return snippet + html
  const at = m.index + m[0].length
  return html.slice(0, at) + snippet + html.slice(at)
}

/** Inserts `snippet` right before </body>, or at the end when there is none. */
function beforeBodyClose(html: string, snippet: string): string {
  const at = html.search(/<\/body\s*>/i)
  return at < 0 ? html + snippet : html.slice(0, at) + snippet + html.slice(at)
}

function preheader(preview: string): string {
  if (!preview) return ''
  return `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preview)}${'&#8204;&nbsp;'.repeat(40)}</div>`
}

function renderPastedHtml(input: RenderInput, subject: string, preview: string): RenderedEmail {
  const r = input.recipient
  const unsub = escapeHtml(input.unsubscribeUrl)
  // Scripts never run in mail apps and some spam filters punish them.
  let html = input.body.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
  html = personalize(html, r, escapeHtml)

  const placed = hasUnsubscribePlaceholder(html)
  html = html.replace(/\{\s*unsubscribe_url\s*\}/g, unsub)
  if (!placed) {
    const senderName = escapeHtml(input.sender.name || '')
    const address = (input.sender.address ?? '').trim()
    html = beforeBodyClose(
      html,
      `<div style="max-width:600px;margin:0 auto;padding:16px 12px 24px;text-align:center;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;color:#6b7280">` +
        (senderName ? `${senderName}<br>` : '') +
        (address ? `${escapeHtml(address).replace(/\n/g, ', ')}<br>` : '') +
        `<a href="${unsub}" style="color:#6b7280;text-decoration:underline">Unsubscribe</a></div>`,
    )
  }
  // Text version before the hidden preview line goes in, so it isn't repeated there.
  let text = htmlToText(html)
  if (!text.includes(input.unsubscribeUrl)) text += `\n\nUnsubscribe: ${input.unsubscribeUrl}`

  if (preview) html = afterBodyOpen(html, preheader(preview))
  if (!/<html\b/i.test(html)) {
    html = `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${escapeHtml(subject)}</title>\n</head>\n<body style="margin:0;padding:0">\n${html}\n</body>\n</html>`
  }

  return { subject, html, text }
}

/** The whole email: branded header, body, footer with the unsubscribe link. */
export function renderCampaignEmail(input: RenderInput): RenderedEmail {
  if (input.bodyFormat === 'html') {
    const subject = personalize(input.subject, input.recipient).replace(/[\r\n]+/g, ' ').trim()
    return renderPastedHtml(input, subject, personalize(input.previewText ?? '', input.recipient).trim())
  }
  const accent = safeColor(input.accentColor)
  const r = input.recipient
  const subject = personalize(input.subject, r).replace(/[\r\n]+/g, ' ').trim()
  const preview = personalize(input.previewText ?? '', r).trim()
  const bodyHtml = personalize(bodyToHtml(input.body, accent), r, escapeHtml)
  const senderName = escapeHtml(input.sender.name || '')
  const address = (input.sender.address ?? '').trim()
  const unsub = escapeHtml(input.unsubscribeUrl)

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preview)}${'&#8204;&nbsp;'.repeat(preview ? 40 : 0)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif">
<tr><td style="background:${accent};padding:24px 32px;font-size:22px;font-weight:bold;color:#ffffff">${senderName}</td></tr>
<tr><td style="padding:32px">
${bodyHtml}
</td></tr>
<tr><td style="padding:20px 32px 28px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.6;color:#6b7280">
${senderName ? `<div style="font-weight:bold;color:#374151">${senderName}</div>` : ''}
${address ? `<div>${escapeHtml(address).replace(/\n/g, '<br>')}</div>` : ''}
<div style="margin-top:10px">You're getting this email because you're in touch with ${senderName || 'us'}. <a href="${unsub}" style="color:#6b7280;text-decoration:underline">Unsubscribe</a></div>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`

  const footer = [
    '',
    '--',
    input.sender.name,
    address,
    `Unsubscribe: ${input.unsubscribeUrl}`,
  ]
    .filter((l) => l !== null && l !== undefined)
    .join('\n')
  const text = `${personalize(bodyToText(input.body), r)}\n${footer}`.replace(/\n{3,}/g, '\n\n')

  return { subject, html, text }
}
