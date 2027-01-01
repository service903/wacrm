import { describe, expect, it } from 'vitest'

import {
  CampaignError,
  dedupeMembers,
  oneClickUrl,
  parseAudience,
  parseCampaignInput,
  readinessProblem,
  unsubscribePageUrl,
  unsubscribeToken,
  verifyUnsubscribeToken,
} from './campaigns'

const ID = '7d3c6a52-1f0e-4b7a-9f61-2a4f8c9b0d11'
const OTHER = '11111111-2222-4333-8444-555555555555'

describe('unsubscribe tokens', () => {
  it('round-trips and rejects tampering', () => {
    const token = unsubscribeToken(ID, 'secret-1')
    expect(verifyUnsubscribeToken(token, 'secret-1')).toBe(ID)
    expect(verifyUnsubscribeToken(token, 'secret-2')).toBeNull()
    const [, sig] = token.split('.')
    expect(verifyUnsubscribeToken(`${OTHER}.${sig}`, 'secret-1')).toBeNull()
    expect(verifyUnsubscribeToken(`${ID}.`, 'secret-1')).toBeNull()
    expect(verifyUnsubscribeToken('test', 'secret-1')).toBeNull()
    expect(verifyUnsubscribeToken('not-a-uuid.abc', 'secret-1')).toBeNull()
  })

  it('builds the page and one-click links', () => {
    expect(unsubscribePageUrl('https://crm.x.com', 'a.b')).toBe('https://crm.x.com/unsubscribe/a.b')
    expect(oneClickUrl('https://crm.x.com', 'a.b')).toBe('https://crm.x.com/api/email/unsubscribe?t=a.b')
  })
})

describe('parseAudience', () => {
  it('keeps valid ids only and defaults to lists', () => {
    expect(parseAudience({ type: 'tags', tag_ids: [ID, 'x', ID], list_ids: 'no' })).toEqual({
      type: 'tags',
      tag_ids: [ID],
      list_ids: [],
    })
    expect(parseAudience(null)).toEqual({ type: 'lists', tag_ids: [], list_ids: [] })
    expect(parseAudience({ type: 'everyone' }).type).toBe('lists')
  })
})

describe('parseCampaignInput', () => {
  it('takes only fields that are present', () => {
    expect(parseCampaignInput({ subject: 'Hi\nthere', other: 1 })).toEqual({ subject: 'Hi there' })
  })

  it('refuses bad colours and overlong text', () => {
    expect(() => parseCampaignInput({ accent_color: 'red' })).toThrow(CampaignError)
    expect(() => parseCampaignInput({ subject: 'x'.repeat(201) })).toThrow(CampaignError)
    expect(() => parseCampaignInput({ body: 5 })).toThrow(CampaignError)
  })
})

describe('readinessProblem', () => {
  const ok = { subject: 'Hi', body: 'Text', audience: { type: 'all' as const, tag_ids: [], list_ids: [] } }
  it('says what is missing', () => {
    expect(readinessProblem(ok)).toBeNull()
    expect(readinessProblem({ ...ok, subject: ' ' })).toMatch(/subject/i)
    expect(readinessProblem({ ...ok, body: '' })).toMatch(/write/i)
    expect(readinessProblem({ ...ok, audience: { type: 'lists', tag_ids: [], list_ids: [] } })).toMatch(/list/i)
    expect(readinessProblem({ ...ok, audience: { type: 'tags', tag_ids: [], list_ids: [] } })).toMatch(/tag/i)
    expect(readinessProblem({ ...ok, audience: { type: 'companies', tag_ids: [], list_ids: [], company_ids: [] } })).toMatch(/company/i)
  })
})

describe('dedupeMembers', () => {
  it('lowercases, drops invalid addresses and keeps the first of each', () => {
    expect(
      dedupeMembers([
        { email: ' Ravi@X.com ', name: ' Ravi ', contact_id: 'c1' },
        { email: 'ravi@x.com', name: 'Other', contact_id: null },
        { email: 'not-an-email', name: '', contact_id: null },
        { email: '', name: '', contact_id: null },
      ]),
    ).toEqual([{ email: 'ravi@x.com', name: 'Ravi', contact_id: 'c1' }])
  })
})

describe('parseCampaignInput body format', () => {
  it('accepts markup and html only', () => {
    expect(parseCampaignInput({ body_format: 'html' })).toEqual({ body_format: 'html' })
    expect(() => parseCampaignInput({ body_format: 'mjml' })).toThrow(CampaignError)
  })

  it('allows large HTML bodies up to 200,000 characters', () => {
    expect(parseCampaignInput({ body: 'x'.repeat(200_000) }).body).toHaveLength(200_000)
    expect(() => parseCampaignInput({ body: 'x'.repeat(200_001) })).toThrow(CampaignError)
  })
})

describe('companies audience', () => {
  const COMPANY = '22222222-2222-4222-8222-222222222222'
  it('keeps the chosen companies once each', () => {
    expect(parseAudience({ type: 'companies', company_ids: [COMPANY, 'x', COMPANY] })).toMatchObject({ type: 'companies', company_ids: [COMPANY] })
  })
})
