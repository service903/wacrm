import { describe, expect, it } from 'vitest'

import {
  buildCarouselSendComponent,
  buildMetaCarouselComponent,
  parseMetaCarousel,
  validateCarouselCards,
} from './template-carousel'
import { buildMetaTemplatePayload } from './template-components'
import { buildSendComponents } from './template-send-builder'
import { validateTemplatePayload } from './template-validators'
import type { MessageTemplate, TemplateCarouselCard } from '@/types'

const card = (n: number): TemplateCarouselCard => ({
  media_type: 'image',
  media_url: `https://x.supabase.co/c${n}.jpg`,
  header_handle: `4::h${n}`,
  body: `Service ${n}`,
  buttons: [
    { type: 'QUICK_REPLY', text: 'Book now' },
    { type: 'URL', text: 'Learn more', url: `https://www.lglright.com/s${n}` },
  ],
})

describe('validateCarouselCards', () => {
  it('accepts 2 matching cards', () => {
    expect(validateCarouselCards([card(1), card(2)])).toBeNull()
  })
  it('rejects bad shapes', () => {
    expect(validateCarouselCards([card(1)])).toMatch(/at least 2/)
    expect(validateCarouselCards(Array.from({ length: 11 }, (_, i) => card(i)))).toMatch(/at most 10/)
    expect(validateCarouselCards([card(1), { ...card(2), media_type: 'video' }])).toMatch(/same media/)
    expect(validateCarouselCards([card(1), { ...card(2), body: '' }])).toMatch(/every card has text/)
    expect(validateCarouselCards([card(1), { ...card(2), buttons: [{ type: 'QUICK_REPLY', text: 'Hi' }] }])).toMatch(
      /same buttons/,
    )
    expect(validateCarouselCards([card(1), { ...card(2), body: 'x'.repeat(161) }])).toMatch(/160/)
    expect(validateCarouselCards([card(1), { ...card(2), media_url: undefined, header_handle: undefined }])).toMatch(
      /image to card 2/,
    )
  })
})

describe('create payload', () => {
  it('is body + carousel only', () => {
    const payload = {
      name: 'services_carousel',
      category: 'Marketing' as const,
      language: 'en_US',
      body_text: 'Our services for {{1}} this month',
      sample_values: { body: ['Anu'] },
      carousel_cards: [card(1), card(2)],
    }
    expect(() => validateTemplatePayload(payload)).not.toThrow()
    const meta = buildMetaTemplatePayload(payload)
    expect(meta.category).toBe('MARKETING')
    expect(meta.components.map((c) => c.type)).toEqual(['BODY', 'CAROUSEL'])
    expect(buildMetaCarouselComponent([card(1)]).cards[0].components).toEqual([
      { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['4::h1'] } },
      { type: 'BODY', text: 'Service 1' },
      {
        type: 'BUTTONS',
        buttons: [
          { type: 'QUICK_REPLY', text: 'Book now' },
          { type: 'URL', text: 'Learn more', url: 'https://www.lglright.com/s1' },
        ],
      },
    ])
  })
  it('refuses a utility carousel or a footer', () => {
    const base = { name: 'x', language: 'en_US', body_text: 'Hi', carousel_cards: [card(1), card(2)] }
    expect(() => validateTemplatePayload({ ...base, category: 'Utility' })).toThrow(/Marketing/)
    expect(() => validateTemplatePayload({ ...base, category: 'Marketing', footer_text: 'f' })).toThrow(/footer/)
  })
})

describe('send payload', () => {
  it('sends every card with its media and quick-reply payloads', () => {
    const template = {
      id: 't',
      user_id: 'u',
      name: 'services_carousel',
      category: 'Marketing',
      body_text: 'Our services for {{1}} this month',
      carousel_cards: [card(1), card(2)],
      created_at: '',
    } as MessageTemplate
    const components = buildSendComponents(template, { body: ['Anu'] })
    expect(components[0]).toMatchObject({ type: 'body' })
    expect(components[1]).toEqual(buildCarouselSendComponent([card(1), card(2)]))
    expect(buildCarouselSendComponent([card(1)]).cards[0]).toEqual({
      card_index: 0,
      components: [
        { type: 'header', parameters: [{ type: 'image', image: { link: 'https://x.supabase.co/c1.jpg' } }] },
        { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'Book now' }] },
      ],
    })
  })
  it('refuses a card without media', () => {
    expect(() => buildCarouselSendComponent([{ ...card(1), media_url: undefined }])).toThrow(/card 1/)
  })
})

describe('parseMetaCarousel', () => {
  it('reads the CAROUSEL component from a synced template', () => {
    const cards = parseMetaCarousel({
      type: 'CAROUSEL',
      cards: [
        {
          components: [
            { type: 'HEADER', format: 'VIDEO', example: { header_handle: ['https://scontent.x/v.mp4'] } },
            { type: 'BUTTONS', buttons: [{ type: 'PHONE_NUMBER', text: 'Call', phone_number: '+919074511603' }] },
          ],
        },
      ],
    })
    expect(cards).toEqual([
      {
        media_type: 'video',
        header_handle: 'https://scontent.x/v.mp4',
        body: undefined,
        buttons: [{ type: 'PHONE_NUMBER', text: 'Call', phone_number: '+919074511603' }],
      },
    ])
    expect(parseMetaCarousel({ type: 'BODY' })).toBeNull()
  })
})
