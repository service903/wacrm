import { describe, expect, it } from 'vitest'

import { dueAt, fillWords, parseAudience, parseSteps, startProblem } from './plan'

const TAG = '11111111-1111-4111-8111-111111111111'

describe('parseSteps', () => {
  it('orders steps by day and keeps only what the channel uses', () => {
    const steps = parseSteps([
      { channel: 'email', day_offset: '3', subject: 'Hi', body: 'There', template_name: 'x' },
      { channel: 'whatsapp', day_offset: 0, template_name: 'welcome', template_params: ['{{contact.name}}'], body: 'no' },
    ])
    expect(steps.map((s) => s.day_offset)).toEqual([0, 3])
    expect(steps[0].body).toBe('')
    expect(steps[1].template_name).toBeNull()
  })

  it('keeps the day in range', () => {
    expect(parseSteps([{ day_offset: 900 }, { day_offset: -4 }]).map((s) => s.day_offset)).toEqual([0, 365])
  })
})

describe('startProblem', () => {
  const step = parseSteps([{ channel: 'whatsapp', template_name: 'welcome' }])

  it('needs people and a message', () => {
    expect(startProblem(step, parseAudience({ type: 'tags', tagIds: [] }))).toMatch(/Choose who/)
    expect(startProblem([], parseAudience({ type: 'all' }))).toMatch(/at least one/)
    expect(startProblem(step, parseAudience({ type: 'tags', tagIds: [TAG] }))).toBeNull()
  })

  it('refuses an empty template blank', () => {
    const steps = parseSteps([{ channel: 'whatsapp', template_name: 'welcome', template_params: [' '] }])
    expect(startProblem(steps, parseAudience({ type: 'all' }))).toMatch(/blank/)
  })
})

describe('dueAt', () => {
  // 25 December 2026, 15:30 in India.
  const from = new Date('2026-12-25T10:00:00Z')

  it('sends day 0 at once', () => {
    expect(dueAt(from, 0, 10, 'Asia/Kolkata')).toEqual(from)
  })

  it('sends later days at the send hour in the zone', () => {
    expect(dueAt(from, 3, 10, 'Asia/Kolkata').toISOString()).toBe('2026-12-28T04:30:00.000Z')
  })

  it('crosses a year end', () => {
    expect(dueAt(from, 7, 10, 'Asia/Kolkata').toISOString()).toBe('2027-01-01T04:30:00.000Z')
  })
})

describe('fillWords', () => {
  it('fills the contact blanks, never leaving one empty', () => {
    expect(fillWords('Dear {{contact.first_name}} of {{ contact.company }}', { name: 'Anu Raj' })).toBe('Dear Anu of -')
    expect(fillWords('{{contact.name}}', {})).toBe('there')
  })
})
