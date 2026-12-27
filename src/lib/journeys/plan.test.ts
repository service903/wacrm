import { describe, expect, it } from 'vitest'

import { MAX_PEOPLE, conditionMet, dueAt, fillWords, parseAudience, parseSteps, pickJoiners, startProblem } from './plan'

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

describe('conditions', () => {
  const wa = (day: number, extra = {}) => ({ channel: 'whatsapp', template_name: 't', day_offset: day, ...extra })
  const audience = parseAudience({ type: 'all' })

  it('follows the message it points at when days reorder them', () => {
    const steps = parseSteps([wa(5), wa(7, { condition: 'read', condition_position: 3 }), wa(0)])
    expect(steps.map((s) => s.day_offset)).toEqual([0, 5, 7])
    expect(steps[2].condition_position).toBe(1)
  })

  it('needs an earlier day, and no reply branch while replies stop the campaign', () => {
    const same = parseSteps([wa(0), wa(0, { condition: 'read', condition_position: 1 })])
    expect(startProblem(same, audience)).toMatch(/earlier day/)
    const replied = parseSteps([wa(0), wa(2, { condition: 'replied', condition_position: 1 })])
    expect(startProblem(replied, audience)).toBeNull()
    expect(startProblem(replied, audience, true)).toMatch(/turn off/)
  })

  it('counts a reply as read, and matches nothing for a message never sent', () => {
    const got = { sent: true, read: false, clicked: false, replied: true }
    expect(conditionMet('read', got)).toBe(true)
    expect(conditionMet('not_read', got)).toBe(false)
    expect(conditionMet('not_replied', { sent: false, read: false, clicked: false, replied: false })).toBe(false)
  })
})

describe('click conditions', () => {
  const audience = parseAudience({ type: 'all' })
  const mail = { channel: 'email', subject: 'Hi', body: 'There', day_offset: 0 }
  const after = { ...mail, day_offset: 2, condition: 'clicked', condition_position: 1 }

  it('looks at an email, never at a WhatsApp message', () => {
    expect(startProblem(parseSteps([mail, after]), audience)).toBeNull()
    const wa = { channel: 'whatsapp', template_name: 't', day_offset: 0 }
    expect(startProblem(parseSteps([wa, after]), audience)).toMatch(/clicks can only/)
  })

  it('needs the email to have gone out', () => {
    const opened = { sent: true, read: true, clicked: false, replied: false }
    expect(conditionMet('clicked', opened)).toBe(false)
    expect(conditionMet('not_clicked', opened)).toBe(true)
    expect(conditionMet('clicked', { ...opened, clicked: true })).toBe(true)
    expect(conditionMet('not_clicked', { ...opened, sent: false })).toBe(false)
  })
})

describe('pickJoiners', () => {
  it('leaves out anyone in the campaign before, and opted out contacts', () => {
    expect(pickJoiners(['a', 'b', 'c', 'c'], new Set(['a']), new Set(['b']))).toEqual(['c'])
  })

  it('stops at the most a campaign can hold', () => {
    const known = new Set(Array.from({ length: MAX_PEOPLE - 1 }, (_, i) => `k${i}`))
    expect(pickJoiners(['x', 'y'], known, new Set())).toEqual(['x'])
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

describe('HTML emails', () => {
  it('keeps a long design whole and marks it', () => {
    const design = `<p>${'x'.repeat(50_000)}</p>`
    const [html] = parseSteps([{ channel: 'email', body_format: 'html', body: design }])
    expect(html.body_format).toBe('html')
    expect(html.body).toHaveLength(design.length)
    expect(parseSteps([{ channel: 'email', body: design }])[0].body).toHaveLength(20_000)
  })

  it('escapes the words filled into a design', () => {
    expect(fillWords('{{contact.company}}', { company: '<b>' }, (s) => s.replace(/</g, '&lt;'))).toBe('&lt;b>')
  })
})

describe('fillWords', () => {
  it('fills the contact blanks, never leaving one empty', () => {
    expect(fillWords('Dear {{contact.first_name}} of {{ contact.company }}', { name: 'Anu Raj' })).toBe('Dear Anu of -')
    expect(fillWords('{{contact.name}}', {})).toBe('there')
  })
})
