// ============================================================
// WhatsApp media card carousel templates - pure helpers.
//
// One marketing template = a message body + 2-10 swipeable cards. Each
// card has an image or video header, optional short text and 1-2
// buttons. Meta's rules (developers.facebook.com, "Media card carousel
// templates"): all cards have the same components - same header format,
// body on all or none, same button types in the same order; card text
// up to 160 characters; button labels up to 25; the template can only
// ever be sent with the number of cards it was created with.
//
// v1 keeps cards static (no variables in card text or URLs); the
// message body above the cards may still use {{1}}-style variables.
// ============================================================

import type { TemplateCarouselCard } from '@/types'

export const CAROUSEL_LIMITS = {
  minCards: 2,
  maxCards: 10,
  cardBodyMax: 160,
  maxButtons: 2,
  buttonTextMax: 25,
  phoneMax: 20,
  urlMax: 2000,
} as const

export type CarouselButtonType = 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER'

/** Problems in human words; empty when the cards are valid. */
export function validateCarouselCards(cards: unknown): string | null {
  if (!Array.isArray(cards)) return 'Add the carousel cards.'
  if (cards.length < CAROUSEL_LIMITS.minCards) return 'A carousel needs at least 2 cards.'
  if (cards.length > CAROUSEL_LIMITS.maxCards) return 'A carousel can have at most 10 cards.'

  const first = cards[0] as Partial<TemplateCarouselCard>
  const mediaType = first?.media_type
  if (mediaType !== 'image' && mediaType !== 'video') return 'Choose image or video for the cards.'
  const withBody = typeof first.body === 'string' && first.body.trim() !== ''
  const buttonTypes = Array.isArray(first.buttons) ? first.buttons.map((b) => b?.type) : []
  if (buttonTypes.length < 1 || buttonTypes.length > CAROUSEL_LIMITS.maxButtons) {
    return 'Each card needs 1 or 2 buttons.'
  }

  for (let i = 0; i < cards.length; i++) {
    const n = i + 1
    const c = cards[i] as Partial<TemplateCarouselCard>
    if (!c || typeof c !== 'object') return `Card ${n} is empty.`
    if (c.media_type !== mediaType) return 'All cards must use the same media type (all images or all videos).'
    if (!c.media_url && !c.header_handle) return `Add a${mediaType === 'image' ? 'n image' : ' video'} to card ${n}.`
    if (c.media_url && !/^https:\/\//i.test(c.media_url)) return `Card ${n}: the media link must start with https://.`
    const body = typeof c.body === 'string' ? c.body.trim() : ''
    if (withBody !== (body !== '')) return 'Either every card has text, or none do.'
    if (body.length > CAROUSEL_LIMITS.cardBodyMax) return `Card ${n} text is longer than 160 characters.`
    if (/\{\{\s*\w+\s*\}\}/.test(body)) return `Card ${n}: variables like {{1}} are not supported in card text.`
    const buttons = Array.isArray(c.buttons) ? c.buttons : []
    if (buttons.length !== buttonTypes.length || buttons.some((b, j) => b?.type !== buttonTypes[j])) {
      return 'Every card must have the same buttons, in the same order.'
    }
    for (const b of buttons) {
      const text = typeof b?.text === 'string' ? b.text.trim() : ''
      if (!text) return `Card ${n}: every button needs a label.`
      if (text.length > CAROUSEL_LIMITS.buttonTextMax) return `Card ${n}: button labels are limited to 25 characters.`
      if (b.type === 'URL') {
        const url = (b as { url?: string }).url ?? ''
        if (!/^https?:\/\/\S+$/i.test(url) || url.length > CAROUSEL_LIMITS.urlMax) {
          return `Card ${n}: enter a full website link (https://...).`
        }
        if (/\{\{/.test(url)) return `Card ${n}: variables are not supported in carousel links.`
      } else if (b.type === 'PHONE_NUMBER') {
        const phone = ((b as { phone_number?: string }).phone_number ?? '').trim()
        if (!/^\+?\d{6,19}$/.test(phone.replace(/[\s-]/g, ''))) return `Card ${n}: enter a phone number with country code.`
      } else if (b.type !== 'QUICK_REPLY') {
        return `Card ${n}: only quick reply, website and call buttons are allowed.`
      }
    }
  }
  return null
}

// ---------- Create (POST /{waba}/message_templates) ----------

export interface MetaCarouselComponent {
  type: 'CAROUSEL'
  cards: Array<{ components: Array<Record<string, unknown>> }>
}

export function buildMetaCarouselComponent(cards: TemplateCarouselCard[]): MetaCarouselComponent {
  return {
    type: 'CAROUSEL',
    cards: cards.map((c) => {
      const components: Array<Record<string, unknown>> = [
        {
          type: 'HEADER',
          format: c.media_type === 'video' ? 'VIDEO' : 'IMAGE',
          example: { header_handle: [c.header_handle ?? ''] },
        },
      ]
      if (c.body?.trim()) components.push({ type: 'BODY', text: c.body.trim() })
      components.push({
        type: 'BUTTONS',
        buttons: c.buttons.map((b) => {
          if (b.type === 'URL') return { type: 'URL', text: b.text.trim(), url: b.url.trim() }
          if (b.type === 'PHONE_NUMBER') {
            return { type: 'PHONE_NUMBER', text: b.text.trim(), phone_number: b.phone_number.replace(/[\s-]/g, '') }
          }
          return { type: 'QUICK_REPLY', text: b.text.trim() }
        }),
      })
      return { components }
    }),
  }
}

// ---------- Send (POST /{phone}/messages, type template) ----------

export interface MetaCarouselSendComponent {
  type: 'carousel'
  cards: Array<{ card_index: number; components: Array<Record<string, unknown>> }>
}

/**
 * The carousel part of a template send. Every card's media must be
 * sent each time; quick-reply buttons get their label as payload so a
 * tap arrives in the inbox as readable text.
 */
export function buildCarouselSendComponent(cards: TemplateCarouselCard[]): MetaCarouselSendComponent {
  return {
    type: 'carousel',
    cards: cards.map((c, i) => {
      if (!c.media_url) {
        throw new Error(`Carousel card ${i + 1} has no image or video link. Open the template and add one.`)
      }
      const kind = c.media_type === 'video' ? 'video' : 'image'
      const components: Array<Record<string, unknown>> = [
        { type: 'header', parameters: [{ type: kind, [kind]: { link: c.media_url } }] },
      ]
      c.buttons.forEach((b, j) => {
        if (b.type === 'QUICK_REPLY') {
          components.push({
            type: 'button',
            sub_type: 'quick_reply',
            index: String(j),
            parameters: [{ type: 'payload', payload: b.text.trim().slice(0, 256) }],
          })
        }
      })
      return { card_index: i, components }
    }),
  }
}

// ---------- Sync (GET message_templates) ----------

type Loose = Record<string, unknown>

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** Cards from Meta's CAROUSEL component; null when it isn't one. */
export function parseMetaCarousel(component: unknown): TemplateCarouselCard[] | null {
  if (!component || typeof component !== 'object') return null
  const c = component as Loose
  if (str(c.type).toUpperCase() !== 'CAROUSEL' || !Array.isArray(c.cards)) return null
  const out: TemplateCarouselCard[] = []
  for (const raw of c.cards) {
    const comps = Array.isArray((raw as Loose)?.components) ? ((raw as Loose).components as Loose[]) : []
    const header = comps.find((x) => str(x?.type).toUpperCase() === 'HEADER')
    const body = comps.find((x) => str(x?.type).toUpperCase() === 'BODY')
    const buttons = comps.find((x) => str(x?.type).toUpperCase() === 'BUTTONS')
    const example = (header?.example ?? {}) as Loose
    const handle = Array.isArray(example.header_handle) ? str(example.header_handle[0]) : ''
    const parsedButtons: TemplateCarouselCard['buttons'] = []
    for (const b of (Array.isArray(buttons?.buttons) ? buttons.buttons : []) as Loose[]) {
      const type = str(b?.type).toUpperCase()
      if (type === 'QUICK_REPLY') parsedButtons.push({ type: 'QUICK_REPLY', text: str(b.text) })
      else if (type === 'URL') parsedButtons.push({ type: 'URL', text: str(b.text), url: str(b.url) })
      else if (type === 'PHONE_NUMBER') {
        parsedButtons.push({ type: 'PHONE_NUMBER', text: str(b.text), phone_number: str(b.phone_number) })
      }
    }
    out.push({
      media_type: str(header?.format).toUpperCase() === 'VIDEO' ? 'video' : 'image',
      header_handle: handle || undefined,
      body: str(body?.text) || undefined,
      buttons: parsedButtons,
    })
  }
  return out.length ? out : null
}
