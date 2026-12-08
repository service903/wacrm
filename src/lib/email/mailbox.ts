// ============================================================
// CRM mailbox helpers (migration 078). Pure functions, no I/O.
//
// Addresses live at the CRM's mail domain, taken from
// EMAIL_FROM_ADDRESS (crm@mail.lglright.com > mail.lglright.com):
//   <local>@domain             the business's mailbox address
//   <local>+t<thread>@domain   Reply-To for one thread, so the
//                              customer's reply finds its conversation
// ============================================================

/** The domain mail is sent from and received at, e.g. mail.lglright.com. */
export function mailDomain(): string | null {
  const from = process.env.EMAIL_FROM_ADDRESS ?? ''
  const at = from.lastIndexOf('@')
  return at > 0 ? from.slice(at + 1).toLowerCase() : null
}

/** A valid mailbox name from free text: lowercase letters, digits, dots, hyphens. */
export function slugifyLocalPart(input: string): string {
  const slug = input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '')
    .replace(/[.-]{2,}/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 40)
    .replace(/[.-]+$/g, '')
  return slug
}

const LOCAL_RE = /^[a-z0-9]([a-z0-9.-]{0,38}[a-z0-9])?$/

/** Names kept for the platform itself. */
const RESERVED = new Set([
  'crm', 'admin', 'administrator', 'postmaster', 'abuse', 'noreply', 'no-reply', 'support',
  'help', 'billing', 'security', 'hostmaster', 'webmaster', 'mailer-daemon', 'root', 'info',
])

export function isValidLocalPart(local: string): boolean {
  return LOCAL_RE.test(local) && !RESERVED.has(local) && !local.includes('+')
}

export function mailboxAddress(local: string, domain: string): string {
  return `${local}@${domain}`
}

/** Thread ids are UUIDs; the tag is the 32 hex digits without dashes. */
export function threadTag(threadId: string): string {
  return threadId.replace(/-/g, '').toLowerCase()
}

export function replyAddress(local: string, threadId: string, domain: string): string {
  return `${local}+t${threadTag(threadId)}@${domain}`
}

function tagToUuid(tag: string): string | null {
  if (!/^[0-9a-f]{32}$/.test(tag)) return null
  return `${tag.slice(0, 8)}-${tag.slice(8, 12)}-${tag.slice(12, 16)}-${tag.slice(16, 20)}-${tag.slice(20)}`
}

/**
 * For an address at our domain: the mailbox name and, when it carries a
 * thread tag, the thread id. Null for any other domain.
 */
export function parseOurAddress(
  address: string,
  domain: string,
): { local: string; threadId: string | null } | null {
  const email = extractEmail(address)
  if (!email) return null
  const at = email.lastIndexOf('@')
  if (email.slice(at + 1) !== domain.toLowerCase()) return null
  const [local, tag] = email.slice(0, at).split('+', 2)
  if (!local) return null
  return { local, threadId: tag?.startsWith('t') ? tagToUuid(tag.slice(1)) : null }
}

/** The bare address from `Name <a@b.com>` or `a@b.com`, lowercased. */
export function extractEmail(value: string): string | null {
  const angle = value.match(/<([^<>\s]+@[^<>\s]+)>/)
  const raw = (angle ? angle[1] : value).trim().replace(/^mailto:/i, '')
  return /^[^\s@<>]+@[^\s@<>]+$/.test(raw) ? raw.toLowerCase() : null
}

/** The display name from `"Name" <a@b.com>`, or '' when there is none. */
export function extractName(value: string): string {
  const m = value.match(/^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/)
  return m ? m[1].trim() : ''
}

/** Splits a typed recipient list ("a@x.com, b@y.com; c@z.com"). */
export function splitAddresses(input: string | string[] | null | undefined): string[] {
  const parts = Array.isArray(input) ? input : (input ?? '').split(/[,;\n]+/)
  const out: string[] = []
  for (const p of parts) {
    const e = extractEmail(String(p))
    if (e && !out.includes(e)) out.push(e)
  }
  return out
}

/** "Re: Re: Fwd: Hello" > "Hello", for comparing subjects. */
export function baseSubject(subject: string): string {
  return subject.replace(/^\s*((re|fw|fwd|aw|sv)\s*(\[\d+\])?\s*:\s*)+/i, '').trim()
}

export function replySubject(subject: string): string {
  const base = baseSubject(subject)
  return base ? `Re: ${base}` : 'Re:'
}

export function forwardSubject(subject: string): string {
  const base = baseSubject(subject)
  return base ? `Fwd: ${base}` : 'Fwd:'
}

/** Rough plain text from an HTML body, for snippets and search. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h\d|blockquote|table)>/gi, '\n\n')
    .replace(/<\/(li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * The new part of a reply: drops the quoted earlier message ("On ...
 * wrote:" and the lines starting with ">") so the thread doesn't repeat
 * itself. Falls back to the whole text when nothing would be left.
 */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^On .+wrote:\s*$/i.test(line.trim())) break
    if (/^On .+/i.test(line.trim()) && /wrote:\s*$/i.test(lines[i + 1]?.trim() ?? '')) break
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line.trim())) break
    if (/^From: .+/i.test(line.trim()) && /^(Sent|Date): /i.test(lines[i + 1]?.trim() ?? '')) break
    if (line.trim().startsWith('>')) continue
    out.push(line)
  }
  const result = out.join('\n').trim()
  return result || text.trim()
}

export function snippetOf(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 140)
}

/** Plain-text quote of an earlier message, for replies and forwards. */
export function quoteForReply(opts: { from: string; date: string; text: string }): string {
  const quoted = opts.text
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n')
  return `\n\nOn ${opts.date}, ${opts.from} wrote:\n${quoted}`
}

export function forwardBlock(opts: { from: string; date: string; subject: string; to: string; text: string }): string {
  return `\n\n---------- Forwarded message ----------\nFrom: ${opts.from}\nDate: ${opts.date}\nSubject: ${opts.subject}\nTo: ${opts.to}\n\n${opts.text}`
}

/** Safe file name for storage paths. */
export function safeFilename(name: string): string {
  const cleaned = name
    .replace(/[/\\?%*:|"<>\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(-120)
  return cleaned || 'file'
}
