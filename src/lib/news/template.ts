// ============================================================
// News and updates (migration 098): the parts that are safe in the
// browser. The suggested WhatsApp template and input checks.
// ============================================================

import { HTML_MAX } from './designed-page'

export const NEWS_TEMPLATE_NAME = 'news_update'

/**
 * Variables, in order: 1 client name, 2 the update's title, 3 business
 * name. The button opens the full update. The body must not end with a
 * variable: Meta refuses that.
 */
export const NEWS_TEMPLATE_BODY =
  'Dear {{1}},\n\nHere is an update for you: {{2}}.\n\nTap the button below to read it.\n\nSent by {{3}}. Reply STOP if you do not want these updates.'

export const NEWS_TEMPLATE_SAMPLES = ['Anu', 'GSTR-1 due date extended to 15 January', 'Legalright']

/** The template as sent to /api/whatsapp/templates/submit. */
export function newsTemplatePayload(readBase: string, buttonText: string) {
  return {
    name: NEWS_TEMPLATE_NAME,
    category: 'Marketing' as const,
    language: 'en',
    body_text: NEWS_TEMPLATE_BODY,
    sample_values: { body: NEWS_TEMPLATE_SAMPLES },
    buttons: [
      {
        type: 'URL' as const,
        text: buttonText,
        url: `${readBase}{{1}}`,
        example: `${readBase}x7Kq2mVb9TzR4LwPa1NcYe`,
      },
    ],
  }
}

export const TITLE_MAX = 120
export const BODY_MAX = 5000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type NewsAction = 'draft' | 'schedule' | 'send_now'

export interface NewsInput {
  title: string
  body: string
  /** A pasted design shown instead of the text (migration 134). */
  body_html: string | null
  tag_ids: string[]
  template_name: string | null
  template_language: string | null
  action: NewsAction
  scheduled_at: string | null
  library_id: string | null
}

/** Checks what the News page sends. `now` decides whether a time is in the past. */
export function parseNewsInput(b: Record<string, unknown>, now = new Date()): { value: NewsInput } | { error: string } {
  const title = typeof b.title === 'string' ? b.title.trim().replace(/\s+/g, ' ') : ''
  if (!title || title.length > TITLE_MAX) return { error: `Enter a title (up to ${TITLE_MAX} characters).` }
  const body = typeof b.body === 'string' ? b.body.replace(/\r\n/g, '\n').trim() : ''
  if (body.length > BODY_MAX) return { error: `The update can be up to ${BODY_MAX} characters.` }
  const html = typeof b.body_html === 'string' ? b.body_html.trim() : ''
  if (html.length > HTML_MAX) return { error: 'The design is too large. Use web links for its pictures instead of pictures inside the code.' }
  const tags = Array.isArray(b.tag_ids) ? [...new Set(b.tag_ids.filter((t): t is string => typeof t === 'string' && UUID_RE.test(t)))] : []
  if (tags.length > 20) return { error: 'Choose up to 20 tags.' }
  const templateName = typeof b.template_name === 'string' && b.template_name.trim() ? b.template_name.trim().slice(0, 512) : null
  const templateLanguage =
    templateName && typeof b.template_language === 'string' && b.template_language.trim() ? b.template_language.trim().slice(0, 20) : null
  const action: NewsAction = b.action === 'schedule' ? 'schedule' : b.action === 'send_now' ? 'send_now' : 'draft'
  let scheduledAt: string | null = null
  if (action !== 'draft') {
    if (!body && !html) return { error: 'Write the update before sending it.' }
    if (!tags.length) return { error: 'Choose at least one client tag.' }
    if (!templateName) return { error: 'Choose a WhatsApp template.' }
  }
  if (action === 'schedule') {
    const t = typeof b.scheduled_at === 'string' ? Date.parse(b.scheduled_at) : NaN
    if (!Number.isFinite(t)) return { error: 'Choose when to send it.' }
    if (t < now.getTime() - 60_000) return { error: 'That time has passed. Choose a later time, or send it now.' }
    if (t > now.getTime() + 90 * 86_400_000) return { error: 'Schedule it within the next 90 days.' }
    scheduledAt = new Date(t).toISOString()
  } else if (action === 'send_now') {
    scheduledAt = now.toISOString()
  }
  const libraryId = typeof b.library_id === 'string' && UUID_RE.test(b.library_id) ? b.library_id : null
  return {
    value: {
      title,
      body,
      body_html: html || null,
      tag_ids: tags,
      template_name: templateName,
      template_language: templateLanguage,
      action,
      scheduled_at: scheduledAt,
      library_id: libraryId,
    },
  }
}

/** Splits the body into paragraphs for the public page. */
export function paragraphs(body: string): string[] {
  return body
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
}

/** Checks a Legalright library update (operator only). */
export function parseLibraryInput(b: Record<string, unknown>): { value: { title: string; body: string; topic: string; published: boolean } } | { error: string } {
  const title = typeof b.title === 'string' ? b.title.trim().replace(/\s+/g, ' ') : ''
  if (!title || title.length > TITLE_MAX) return { error: `Enter a title (up to ${TITLE_MAX} characters).` }
  const body = typeof b.body === 'string' ? b.body.replace(/\r\n/g, '\n').trim() : ''
  if (body.length > BODY_MAX) return { error: `The update can be up to ${BODY_MAX} characters.` }
  const published = b.published === true
  if (published && !body) return { error: 'Write the update before publishing it.' }
  const topic = typeof b.topic === 'string' && /^[a-z_]{1,40}$/.test(b.topic) ? b.topic : 'tax'
  return { value: { title, body, topic, published } }
}
