// ============================================================
// Formatted emails written in the CRM's editor. Server only.
//
// The editor sends HTML; anything can be posted to the API, so it is
// cleaned here against a short list of tags (text formatting, lists,
// links, tables) and safe styles, then given inline styles that email
// apps understand (most ignore <style> blocks).
// ============================================================

import sanitizeHtml from 'sanitize-html'

import { htmlToText } from './mailbox'

/** Longest editor HTML accepted (characters). */
export const MAX_EDITOR_HTML = 200_000

const SAFE_VALUE = /^[#a-z0-9.,%() -]+$/i
const COLOR = [/^#[0-9a-f]{3,8}$/i, /^rgba?\([\d\s.,%]+\)$/i, /^[a-z]{3,20}$/i]
const ALIGN = [/^(left|right|center|justify)$/]
const BOX = [SAFE_VALUE]

const TABLE_STYLE = 'border-collapse:collapse;width:100%;margin:8px 0 12px'
const CELL_STYLE = 'border:1px solid #d1d5db;padding:6px 8px;vertical-align:top'
const HEAD_STYLE = 'background-color:#f3f4f6;font-weight:bold'

/** Adds styles in front of whatever the element already had. */
function withStyle(base: string) {
  return (tagName: string, attribs: sanitizeHtml.Attributes) => ({
    tagName,
    attribs: { ...attribs, style: attribs.style ? `${base};${attribs.style}` : base },
  })
}

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'span', 'div', 'code', 'pre',
    'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'blockquote', 'a', 'hr',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'colgroup', 'col',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel'],
    th: ['colspan', 'rowspan', 'style'],
    td: ['colspan', 'rowspan', 'style'],
    col: ['style'],
    '*': ['style'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowProtocolRelative: false,
  allowedStyles: {
    '*': { color: COLOR, 'background-color': COLOR, 'text-align': ALIGN },
    table: { 'border-collapse': BOX, width: BOX, margin: BOX },
    th: { border: BOX, padding: BOX, 'vertical-align': BOX, 'text-align': ALIGN, 'background-color': COLOR, 'font-weight': BOX, width: BOX },
    td: { border: BOX, padding: BOX, 'vertical-align': BOX, 'text-align': ALIGN, 'background-color': COLOR, width: BOX },
    col: { width: BOX, 'min-width': BOX },
    p: { margin: BOX, 'text-align': ALIGN, color: COLOR },
    h1: { margin: BOX, 'font-size': BOX, 'text-align': ALIGN, color: COLOR },
    h2: { margin: BOX, 'font-size': BOX, 'text-align': ALIGN, color: COLOR },
    h3: { margin: BOX, 'font-size': BOX, 'text-align': ALIGN, color: COLOR },
    blockquote: { margin: BOX, padding: BOX, 'border-left': BOX, color: COLOR },
    hr: { border: BOX, 'border-top': BOX, margin: BOX },
  },
  transformTags: {
    a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: '_blank', rel: 'noopener noreferrer' } }),
    table: withStyle(TABLE_STYLE),
    td: withStyle(CELL_STYLE),
    th: withStyle(`${CELL_STYLE};${HEAD_STYLE}`),
    p: withStyle('margin:0 0 8px'),
    h1: withStyle('margin:12px 0 8px;font-size:22px'),
    h2: withStyle('margin:12px 0 8px;font-size:18px'),
    h3: withStyle('margin:10px 0 6px;font-size:16px'),
    blockquote: withStyle('margin:8px 0;padding:4px 12px;border-left:3px solid #d1d5db;color:#4b5563'),
    hr: withStyle('border:0;border-top:1px solid #d1d5db;margin:12px 0'),
  },
}

/** Cleans editor HTML. Empty string when nothing readable is left. */
export function sanitizeEmailHtml(html: string): string {
  const clean = sanitizeHtml(html.slice(0, MAX_EDITOR_HTML), OPTIONS).trim()
  return htmlToText(clean) ? clean : ''
}

/** The cleaned HTML in a plain wrapper with the email's base font. */
export function emailHtmlDocument(clean: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2937">${clean}</div>`
}

/** Plain text copy of a formatted email (for the text part and previews). */
export function emailHtmlToText(clean: string): string {
  return htmlToText(clean.replace(/<\/(td|th)>/gi, '</$1> | '))
    .replace(/ \| *(\n|$)/g, '$1')
    .trim()
}
