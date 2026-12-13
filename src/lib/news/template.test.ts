import { describe, expect, it } from 'vitest'

import { NEWS_TEMPLATE_BODY, newsTemplatePayload, paragraphs, parseNewsInput } from './template'

const TAG = '3f2b8c1e-1d2a-4b5c-8d9e-0a1b2c3d4e5f'
const now = new Date('2026-12-13T06:00:00Z')

describe('news template', () => {
  it('numbers variables in order and does not end with one', () => {
    const order = [...NEWS_TEMPLATE_BODY.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]))
    expect(order).toEqual([1, 2, 3])
    expect(NEWS_TEMPLATE_BODY.trim().endsWith('}}')).toBe(false)
  })

  it('puts the token at the end of the button link', () => {
    const p = newsTemplatePayload('https://crm.example.com/read/', 'Read update')
    expect(p.buttons[0].url).toBe('https://crm.example.com/read/{{1}}')
    expect(p.category).toBe('Marketing')
  })
})

describe('parseNewsInput', () => {
  const base = { title: ' GSTR-1   due date extended ', body: 'Details here.', tag_ids: [TAG, TAG, 'x'], template_name: 'news_update', template_language: 'en' }

  it('saves a draft with only a title', () => {
    const r = parseNewsInput({ title: 'Hello' }, now)
    expect('value' in r && r.value.action).toBe('draft')
  })

  it('cleans the title and tags', () => {
    const r = parseNewsInput({ ...base, action: 'send_now' }, now)
    if (!('value' in r)) throw new Error(r.error)
    expect(r.value.title).toBe('GSTR-1 due date extended')
    expect(r.value.tag_ids).toEqual([TAG])
    expect(r.value.scheduled_at).toBe(now.toISOString())
  })

  it('needs body, tags and template before sending', () => {
    expect('error' in parseNewsInput({ ...base, body: '', action: 'send_now' }, now)).toBe(true)
    expect('error' in parseNewsInput({ ...base, tag_ids: [], action: 'send_now' }, now)).toBe(true)
    expect('error' in parseNewsInput({ ...base, template_name: '', action: 'send_now' }, now)).toBe(true)
  })

  it('checks the scheduled time', () => {
    expect('error' in parseNewsInput({ ...base, action: 'schedule', scheduled_at: '2026-12-12T06:00:00Z' }, now)).toBe(true)
    expect('error' in parseNewsInput({ ...base, action: 'schedule', scheduled_at: '2027-06-01T06:00:00Z' }, now)).toBe(true)
    const r = parseNewsInput({ ...base, action: 'schedule', scheduled_at: '2026-12-14T04:30:00Z' }, now)
    expect('value' in r && r.value.scheduled_at).toBe('2026-12-14T04:30:00.000Z')
  })
})

describe('paragraphs', () => {
  it('splits on blank lines', () => {
    expect(paragraphs('One\nstill one\n\n\nTwo\r\n\r\nThree ')).toEqual(['One\nstill one', 'Two', 'Three'])
  })
})

describe('parseLibraryInput', () => {
  it('needs text before publishing', async () => {
    const { parseLibraryInput } = await import('./template')
    expect('error' in parseLibraryInput({ title: 'X', body: '', published: true })).toBe(true)
    const r = parseLibraryInput({ title: ' X  Y ', body: 'Text', published: true, topic: 'BAD!' })
    expect('value' in r && r.value).toEqual({ title: 'X Y', body: 'Text', topic: 'tax', published: true })
  })
})
