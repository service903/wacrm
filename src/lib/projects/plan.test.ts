import { describe, expect, it } from 'vitest'

import {
  PROJECT_KINDS,
  PROJECT_TEMPLATE_BODY,
  STAGE_PRESETS,
  currentStageIndex,
  parseProject,
  percentSum,
  progressPercent,
  stageAmount,
  updateMessage,
} from './plan'

const ok = {
  name: '  Jacob Varghese,   house at Angamaly ',
  site: 'Angamaly',
  kind: 'house',
  contract_value: 636000000,
  gst_rate: 18,
  hsn: '9954-11',
  due_days: 7,
  owner_phone: '98470 12345',
  owner_name: 'Jacob Varghese',
  stages: STAGE_PRESETS.house,
}

describe('parseProject', () => {
  it('accepts a good project and cleans it', () => {
    const r = parseProject(ok)
    if ('error' in r) throw new Error(r.error)
    expect(r.name).toBe('Jacob Varghese, house at Angamaly')
    expect(r.hsn).toBe('995411')
    expect(r.stages).toHaveLength(7)
    expect(r.status).toBe('active')
  })

  it('needs an owner', () => {
    expect(parseProject({ ...ok, owner_phone: '' })).toEqual({ error: "Enter the owner's WhatsApp number." })
    expect('error' in parseProject({ ...ok, owner_phone: '', contact_id: '11111111-2222-3333-4444-555555555555' })).toBe(false)
  })

  it('needs the shares to add up to 100% when there is a contract', () => {
    const r = parseProject({ ...ok, stages: [{ name: 'Advance', percent: 30 }, { name: 'Completion', percent: 60 }] })
    expect(r).toEqual({ error: 'The stage shares add up to 90%. They must add up to 100%.' })
  })

  it('lets a project without a contract skip the shares', () => {
    const r = parseProject({ ...ok, contract_value: 0, stages: [{ name: 'Foundation', percent: 0 }, { name: 'Roof', percent: 0 }] })
    expect('error' in r).toBe(false)
  })

  it('falls back on safe values', () => {
    const r = parseProject({ ...ok, kind: 'castle', gst_rate: 7, status: 'nope' })
    if ('error' in r) throw new Error(r.error)
    expect([r.kind, r.gst_rate, r.status]).toEqual(['general', 18, 'active'])
  })

  it('rejects bad values', () => {
    expect('error' in parseProject({ ...ok, name: ' ' })).toBe(true)
    expect('error' in parseProject({ ...ok, contract_value: -5 })).toBe(true)
    expect('error' in parseProject({ ...ok, due_days: 120 })).toBe(true)
    expect('error' in parseProject({ ...ok, stages: [{ name: '', percent: 100 }] })).toBe(true)
    expect('error' in parseProject({ ...ok, stages: [] })).toBe(true)
  })
})

describe('presets', () => {
  it('each add up to 100%', () => {
    for (const stages of Object.values(STAGE_PRESETS)) expect(percentSum(stages)).toBe(100)
  })
})

describe('stageAmount', () => {
  it('bills each share in whole rupees and the last stage takes the rest', () => {
    const stages = [{ percent: 33.33 }, { percent: 0 }, { percent: 33.33 }, { percent: 33.34 }]
    const contract = 1000001 // paise
    const amounts = stages.map((_, i) => stageAmount(contract, stages, i))
    expect(amounts[1]).toBe(0)
    expect(amounts[0] % 100).toBe(0)
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(contract)
  })

  it('matches the house plan for a 63.6 lakh contract', () => {
    const s = STAGE_PRESETS.house
    expect(stageAmount(636000000, s, 0)).toBe(63600000)
    expect(stageAmount(636000000, s, 1)).toBe(95400000)
    expect(s.reduce((t, _, i) => t + stageAmount(636000000, s, i), 0)).toBe(636000000)
  })

  it('is 0 without a contract', () => {
    expect(stageAmount(0, STAGE_PRESETS.house, 0)).toBe(0)
  })
})

describe('progress', () => {
  it('counts the shares of the stages done', () => {
    const s = [
      { percent: 10, status: 'done' as const },
      { percent: 15, status: 'done' as const },
      { percent: 75, status: 'in_progress' as const },
    ]
    expect(progressPercent(s)).toBe(25)
    expect(currentStageIndex(s)).toBe(2)
  })

  it('counts stages when nothing bills', () => {
    const s = [
      { percent: 0, status: 'done' as const },
      { percent: 0, status: 'pending' as const },
    ]
    expect(progressPercent(s)).toBe(50)
    expect(currentStageIndex(s)).toBe(1)
  })
})

describe('messages', () => {
  it('writes a friendly update', () => {
    expect(updateMessage({ owner: 'Jacob Varghese', project: 'your house', body: 'Slab done. ', business: 'Skyline Builders' })).toBe(
      'Hi Jacob, an update on your house:\n\nSlab done.\n\nSkyline Builders',
    )
  })

  it('has a template with 4 variables', () => {
    expect(PROJECT_TEMPLATE_BODY.match(/\{\{\d\}\}/g)).toEqual(['{{1}}', '{{2}}', '{{3}}', '{{4}}'])
  })
})

describe('stage person and due date', () => {
  const uid = '3f1c2a10-1111-4222-8333-944445555666'
  const base = { name: 'Job', owner_phone: '9847012345', contract_value: 0 }

  it('keeps them when sent and leaves them out when not', () => {
    const r = parseProject({ ...base, stages: [{ name: 'A', percent: 0, assigned_to: uid, due_date: '2027-01-10' }, { name: 'B', percent: 0 }] })
    if ('error' in r) throw new Error(r.error)
    expect(r.stages[0]).toMatchObject({ assigned_to: uid, due_date: '2027-01-10' })
    expect('assigned_to' in r.stages[1]).toBe(false)
    expect('due_date' in r.stages[1]).toBe(false)
  })

  it('clears a value that is not valid', () => {
    const r = parseProject({ ...base, stages: [{ name: 'A', percent: 0, assigned_to: 'x', due_date: 'soon' }] })
    if ('error' in r) throw new Error(r.error)
    expect(r.stages[0]).toMatchObject({ assigned_to: null, due_date: null })
  })

  it('has a starter list for every kind that bills the whole contract', () => {
    for (const k of PROJECT_KINDS) expect(percentSum(STAGE_PRESETS[k])).toBe(100)
  })
})
