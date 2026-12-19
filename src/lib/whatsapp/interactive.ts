// ============================================================
// Interactive message payload - shared shape + validation.
//
// The persisted, round-trippable representation of a WhatsApp
// interactive message (reply buttons or a list). This is the single
// source of truth used by:
//   - the inbox composer + automation "send interactive" builders,
//   - the send-message core + automation engine (send + persist),
//   - the message bubble + preview (render),
//   - quick replies (store an interactive snippet).
//
// The field names (`id`/`title`/`description` on buttons/rows) match
// `meta-api.ts`'s `InteractiveButton` / `InteractiveListRow` /
// `InteractiveListSection` on purpose, so a payload maps straight onto
// the Meta send args with no translation.
//
// `validateInteractivePayload` mirrors the throws already inside the
// meta-api senders, but returns a result object so callers (API routes,
// activation checks) can surface a clean error to the user *before* the
// network call rather than turning a bad payload into a 400 from Meta
// mid-conversation.
// ============================================================

import { FLOW_CTA_MAX_LENGTH, INTERACTIVE_LIMITS } from './meta-api'
import {
  validatePaymentPayload,
  type InteractivePaymentPayload,
} from '@/lib/payments/whatsapp-pay'

export type { InteractivePaymentPayload }

export interface InteractiveButton {
  /** Stable id echoed back in the webhook when tapped. */
  id: string
  /** Visible label (≤ 20 chars per Meta). */
  title: string
}

export interface InteractiveButtonsPayload {
  kind: 'buttons'
  /** Body text shown above the buttons (≤ 1024 chars). */
  body: string
  /** Optional plain-text header (≤ 60 chars). */
  header?: string
  /** Optional grey footer line (≤ 60 chars). */
  footer?: string
  /**
   * Optional photo or video shown on top instead of a text header
   * (catalog items). Meta fetches it from this public https link.
   */
  header_media?: InteractiveHeaderMedia
  /** 1-3 buttons. */
  buttons: InteractiveButton[]
}

export interface InteractiveHeaderMedia {
  type: 'image' | 'video'
  link: string
}

export interface InteractiveListRow {
  /** Stable id echoed back in the webhook when selected. */
  id: string
  /** Row title (≤ 24 chars per Meta). */
  title: string
  /** Optional secondary line (≤ 72 chars). */
  description?: string
}

export interface InteractiveListSection {
  /** Optional section header shown above its rows. */
  title?: string
  rows: InteractiveListRow[]
}

export interface InteractiveListPayload {
  kind: 'list'
  body: string
  header?: string
  footer?: string
  /** Label of the tap-to-expand button on the message bubble (≤ 20 chars). */
  button_label: string
  /** 1-10 rows TOTAL across all sections. */
  sections: InteractiveListSection[]
}

/**
 * A WhatsApp Flow ("form"): a message with one button that opens a form
 * designed in WhatsApp Manager > Flows. The customer's answers come back
 * as an `nfm_reply` webhook.
 */
export interface InteractiveFlowPayload {
  kind: 'flow'
  body: string
  header?: string
  footer?: string
  /** Meta's numeric Flow id. */
  flow_id: string
  /** The form's name in WhatsApp Manager - display only. */
  flow_name?: string
  /** Label of the button that opens the form (≤ 30 chars). */
  cta: string
  /** 'draft' sends an unpublished form, for testing. */
  mode?: 'draft' | 'published'
  /**
   * The account's form banner, added by the server when it sends the
   * form (public https link Meta fetches).
   */
  header_media?: InteractiveHeaderMedia
}

/**
 * Asks the customer for permission to call them on WhatsApp (needed
 * before the business can start a voice call).
 */
export interface InteractiveCallPermissionPayload {
  kind: 'call_permission'
  body: string
  header?: undefined
  footer?: undefined
}

/**
 * A message with one button that opens a web page (Meta's `cta_url`):
 * the link stays hidden behind the label, e.g. "Pay now".
 */
export interface InteractiveLinkButtonPayload {
  kind: 'link_button'
  body: string
  header?: string
  footer?: string
  /** Button label (≤ 20 chars). */
  button_text: string
  /** https page the button opens. */
  url: string
}

export const LINK_BUTTON_TEXT_MAX = 20

export type InteractiveMessagePayload =
  | InteractiveLinkButtonPayload
  | InteractiveButtonsPayload
  | InteractiveListPayload
  | InteractiveFlowPayload
  | InteractivePaymentPayload
  | InteractiveCallPermissionPayload

export type InteractiveValidation =
  | { ok: true }
  | { ok: false; error: string }

function ok(): InteractiveValidation {
  return { ok: true }
}
function fail(error: string): InteractiveValidation {
  return { ok: false, error }
}

function validateHeaderFooter(
  header: string | undefined,
  footer: string | undefined,
): InteractiveValidation {
  if (header && header.length > INTERACTIVE_LIMITS.headerTextMaxLength) {
    return fail(
      `Header exceeds the ${INTERACTIVE_LIMITS.headerTextMaxLength}-character limit.`,
    )
  }
  if (footer && footer.length > INTERACTIVE_LIMITS.footerMaxLength) {
    return fail(
      `Footer exceeds the ${INTERACTIVE_LIMITS.footerMaxLength}-character limit.`,
    )
  }
  return ok()
}

/**
 * Validate an interactive payload against Meta's hard limits + our
 * structural rules (non-empty ids/titles, unique ids). Returns a result
 * object rather than throwing so API routes can map it to a 400 with a
 * user-facing message.
 *
 * `unknown` in, narrowed here, so it's safe to call straight on a parsed
 * request body.
 */
export function validateInteractivePayload(
  payload: unknown,
): InteractiveValidation {
  if (!payload || typeof payload !== 'object') {
    return fail('Interactive message payload is required.')
  }
  const p = payload as Partial<InteractiveMessagePayload>

  if (typeof p.body !== 'string' || p.body.trim() === '') {
    return fail('Interactive message body text is required.')
  }
  if (p.body.length > INTERACTIVE_LIMITS.bodyMaxLength) {
    return fail(
      `Body text exceeds the ${INTERACTIVE_LIMITS.bodyMaxLength}-character limit.`,
    )
  }
  const hf = validateHeaderFooter(
    (p as { header?: string }).header,
    (p as { footer?: string }).footer,
  )
  if (!hf.ok) return hf

  if (p.kind === 'payment') {
    const error = validatePaymentPayload(p as Partial<InteractivePaymentPayload>)
    return error ? fail(error) : ok()
  }

  if (p.kind === 'call_permission') {
    return ok()
  }

  if (p.kind === 'link_button') {
    const l = p as InteractiveLinkButtonPayload
    if (typeof l.button_text !== 'string' || l.button_text.trim() === '') return fail('The button needs a label.')
    if (l.button_text.length > LINK_BUTTON_TEXT_MAX) {
      return fail(`Button label exceeds the ${LINK_BUTTON_TEXT_MAX}-character limit.`)
    }
    if (typeof l.url !== 'string' || !/^https:\/\/\S+$/i.test(l.url) || l.url.length > 2000) {
      return fail('The button link must start with https://')
    }
    return ok()
  }

  if (p.kind === 'flow') {
    const f = p as InteractiveFlowPayload
    if (typeof f.flow_id !== 'string' || !/^\d{1,32}$/.test(f.flow_id)) {
      return fail('Choose a form to send.')
    }
    if (typeof f.cta !== 'string' || f.cta.trim() === '') {
      return fail('The form needs a button label.')
    }
    if (f.cta.length > FLOW_CTA_MAX_LENGTH) {
      return fail(`Button label exceeds the ${FLOW_CTA_MAX_LENGTH}-character limit.`)
    }
    if (f.mode !== undefined && f.mode !== 'draft' && f.mode !== 'published') {
      return fail('Invalid form mode.')
    }
    return ok()
  }

  if (p.kind === 'buttons') {
    const media = (p as InteractiveButtonsPayload).header_media
    if (media !== undefined) {
      if (!media || (media.type !== 'image' && media.type !== 'video')) {
        return fail('The header must be a photo or a video.')
      }
      if (typeof media.link !== 'string' || !/^https:\/\/\S+$/.test(media.link)) {
        return fail('The header photo or video needs an https link.')
      }
      if ((p as InteractiveButtonsPayload).header) {
        return fail('Use either a text header or a photo or video, not both.')
      }
    }
    const buttons = (p as InteractiveButtonsPayload).buttons
    if (!Array.isArray(buttons) || buttons.length < 1) {
      return fail('Add at least one reply button.')
    }
    if (buttons.length > INTERACTIVE_LIMITS.maxButtons) {
      return fail(
        `A reply-button message allows at most ${INTERACTIVE_LIMITS.maxButtons} buttons.`,
      )
    }
    const seen = new Set<string>()
    for (const b of buttons) {
      if (!b || typeof b.id !== 'string' || b.id.trim() === '') {
        return fail('Every button needs an id.')
      }
      if (seen.has(b.id)) {
        return fail(`Duplicate button id "${b.id}".`)
      }
      seen.add(b.id)
      if (typeof b.title !== 'string' || b.title.trim() === '') {
        return fail('Every button needs a label.')
      }
      if (b.title.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
        return fail(
          `Button label "${b.title}" exceeds the ${INTERACTIVE_LIMITS.buttonTitleMaxLength}-character limit.`,
        )
      }
    }
    return ok()
  }

  if (p.kind === 'list') {
    const list = p as InteractiveListPayload
    if (
      typeof list.button_label !== 'string' ||
      list.button_label.trim() === ''
    ) {
      return fail('The list needs a button label.')
    }
    if (list.button_label.length > INTERACTIVE_LIMITS.buttonTitleMaxLength) {
      return fail(
        `List button label exceeds the ${INTERACTIVE_LIMITS.buttonTitleMaxLength}-character limit.`,
      )
    }
    if (!Array.isArray(list.sections) || list.sections.length < 1) {
      return fail('Add at least one list section.')
    }
    if (list.sections.length > INTERACTIVE_LIMITS.maxListSections) {
      return fail(
        `A list allows at most ${INTERACTIVE_LIMITS.maxListSections} sections.`,
      )
    }
    const seen = new Set<string>()
    let total = 0
    for (const section of list.sections) {
      if (!section || !Array.isArray(section.rows)) {
        return fail('Every list section needs rows.')
      }
      for (const row of section.rows) {
        total++
        if (!row || typeof row.id !== 'string' || row.id.trim() === '') {
          return fail('Every list row needs an id.')
        }
        if (seen.has(row.id)) {
          return fail(`Duplicate list row id "${row.id}".`)
        }
        seen.add(row.id)
        if (typeof row.title !== 'string' || row.title.trim() === '') {
          return fail('Every list row needs a title.')
        }
        if (row.title.length > INTERACTIVE_LIMITS.listRowTitleMaxLength) {
          return fail(
            `List row title "${row.title}" exceeds the ${INTERACTIVE_LIMITS.listRowTitleMaxLength}-character limit.`,
          )
        }
        if (
          row.description &&
          row.description.length >
            INTERACTIVE_LIMITS.listRowDescriptionMaxLength
        ) {
          return fail(
            `List row description exceeds the ${INTERACTIVE_LIMITS.listRowDescriptionMaxLength}-character limit.`,
          )
        }
      }
    }
    if (total < 1) return fail('Add at least one list row.')
    if (total > INTERACTIVE_LIMITS.maxListRowsTotal) {
      return fail(
        `A list allows at most ${INTERACTIVE_LIMITS.maxListRowsTotal} rows in total.`,
      )
    }
    return ok()
  }

  return fail('Interactive message must be reply buttons, a list or a form.')
}

/**
 * Short single-line summary used for `conversations.last_message_text`
 * and quick-reply list rows - the body, trimmed, or a sensible fallback.
 */
export function interactivePayloadPreviewText(
  payload: InteractiveMessagePayload,
): string {
  const body = payload.body?.trim()
  if (body) return body
  if (payload.kind === 'flow') return '[form]'
  if (payload.kind === 'link_button') return '[link]'
  if (payload.kind === 'payment') return '[payment request]'
  if (payload.kind === 'call_permission') return '[call permission request]'
  return payload.kind === 'buttons' ? '[buttons]' : '[list]'
}
