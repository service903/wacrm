/**
 * WhatsApp's text formatting, so the inbox shows a message the way the
 * customer's phone does:
 *
 *   *bold*   _italic_   ~strikethrough~   ```monospace```
 *
 * Like WhatsApp, a marker only counts when the opening one starts a word
 * (start of text, after a space or punctuation) and is followed by a
 * non-space, and the closing one follows a non-space and ends a word.
 * Formatting never crosses a line break, and never touches links, so
 * `https://x.com/_a_` stays a plain link.
 */

export interface FormatSpan {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
}

type Style = 'bold' | 'italic' | 'strike' | 'code'

const MARKERS: Array<{ token: string; style: Style }> = [
  { token: '```', style: 'code' },
  { token: '*', style: 'bold' },
  { token: '_', style: 'italic' },
  { token: '~', style: 'strike' },
]

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi
// Private-use characters stand in for links while formatting is parsed.
const LINK_OPEN = ''
const LINK_CLOSE = ''

function isBoundary(ch: string | undefined): boolean {
  return ch === undefined || /[\s\p{P}\p{S}]/u.test(ch)
}

function isSpace(ch: string | undefined): boolean {
  return ch === undefined || /\s/.test(ch)
}

/** First well formed marker pair at or after `from`, or null. */
function findPair(text: string, from: number): { start: number; end: number; token: string; style: Style } | null {
  for (let i = from; i < text.length; i++) {
    for (const { token, style } of MARKERS) {
      if (!text.startsWith(token, i)) continue
      if (!isBoundary(text[i - 1])) continue
      const innerStart = i + token.length
      if (isSpace(text[innerStart])) continue
      // Closing marker on the same line.
      for (let j = innerStart + 1; j < text.length; j++) {
        if (text[j] === '\n') break
        if (!text.startsWith(token, j)) continue
        if (isSpace(text[j - 1])) continue
        if (!isBoundary(text[j + token.length])) continue
        return { start: i, end: j + token.length, token, style }
      }
    }
  }
  return null
}

function parse(text: string, styles: Omit<FormatSpan, 'text'>): FormatSpan[] {
  const out: FormatSpan[] = []
  let pos = 0
  while (pos < text.length) {
    const pair = findPair(text, pos)
    if (!pair) break
    if (pair.start > pos) out.push({ text: text.slice(pos, pair.start), ...styles })
    const inner = text.slice(pair.start + pair.token.length, pair.end - pair.token.length)
    if (pair.style === 'code') {
      out.push({ text: inner, ...styles, code: true })
    } else {
      out.push(...parse(inner, { ...styles, [pair.style]: true }))
    }
    pos = pair.end
  }
  if (pos < text.length) out.push({ text: text.slice(pos), ...styles })
  return out
}

export function parseWhatsAppFormatting(text: string): FormatSpan[] {
  if (!text) return []
  // Hide links so their characters can't open or close formatting.
  const links: string[] = []
  const masked = text.replace(URL_RE, (m) => {
    // A closing marker or sentence punctuation right after a link is not
    // part of it: "*see https://x.com*" is a bold link.
    const tail = /[*_~.,!?;:)]+$/.exec(m)?.[0] ?? ''
    links.push(m.slice(0, m.length - tail.length))
    return `${LINK_OPEN}${links.length - 1}${LINK_CLOSE}${tail}`
  })
  const unmask = (s: string) =>
    s.replace(new RegExp(`${LINK_OPEN}(\\d+)${LINK_CLOSE}`, 'g'), (_, n) => links[Number(n)] ?? '')
  return parse(masked, {})
    .map((span) => ({ ...span, text: unmask(span.text) }))
    .filter((span) => span.text !== '')
}

/** True when the text has any formatting worth rendering. */
export function hasWhatsAppFormatting(text: string): boolean {
  return parseWhatsAppFormatting(text).some((s) => s.bold || s.italic || s.strike || s.code)
}
