import { describe, expect, it } from 'vitest'

import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'

import { cleanKeywords, isUpdateHour, normalizeStatusSettings, parseStatusSettings, planQueue, statusReply, updateText } from './status'
import { STATUS_TEMPLATE_BODY, statusTemplatePayload } from './status-template'

describe('keywords', () => {
  it('cleans and de-duplicates', () => {
    expect(cleanKeywords('Status, status!, update ,')).toEqual(['Status', 'update'])
    expect(cleanKeywords([])).toBeNull()
    expect(cleanKeywords(Array.from({ length: 11 }, (_, i) => `k${i}`))).toBeNull()
  })
  it('falls back to "status"', () => {
    expect(normalizeStatusSettings(null, 'a').keywords).toEqual(['status'])
    expect(normalizeStatusSettings(null, 'a').bot_enabled).toBe(false)
  })
  it('parses the settings form', () => {
    const r = parseStatusSettings({ bot_enabled: true, keywords: 'status', updates_enabled: true, template_name: ' deal_status_update ', template_language: 'en' })
    expect(r).toEqual({ settings: { bot_enabled: true, keywords: ['status'], updates_enabled: true, template_name: 'deal_status_update', template_language: 'en' } })
    expect('error' in parseStatusSettings({ keywords: '' })).toBe(true)
  })
})

describe('messages', () => {
  it('writes the update line', () => {
    expect(updateText('Documents received.', 'Filing on Friday.')).toBe('Documents received. Next: Filing on Friday')
    expect(updateText('Filed', null)).toBe('Filed')
  })
  it('lists open and completed deals', () => {
    const text = statusReply(
      'Anu Thomas',
      [
        { title: 'GST registration', status: 'open', stage: 'Documents received', note: 'Filing on Friday', expected: '2026-12-19' },
        { title: 'ITR 2026', status: 'won', stage: 'Done', note: 'old note', expected: '2026-07-31' },
      ],
      'Legalright',
    )
    expect(text).toContain('Hi Anu,')
    expect(text).toContain('*GST registration*\nStatus: Documents received\nNext: Filing on Friday\nExpected by: 19 Dec 2026')
    expect(text).toContain('*ITR 2026*\nStatus: Completed ✅')
    expect(text).not.toContain('old note')
    expect(text).toContain('requests:')
  })
  it('says so when nothing is open', () => {
    expect(statusReply(null, [], 'X')).toMatch(/^Hi there, we could not find/)
  })
})

describe('queue', () => {
  const now = new Date('2026-12-11T08:00:00Z')
  const row = (id: string, deal: string, minsAgo: number) => ({
    id,
    account_id: 'a',
    deal_id: deal,
    stage_id: 's',
    created_at: new Date(now.getTime() - minsAgo * 60_000).toISOString(),
  })
  it('sends only the latest settled move per deal', () => {
    const { send, skip } = planQueue([row('1', 'd1', 10), row('2', 'd1', 5), row('3', 'd2', 1), row('4', 'd3', 5 * 24 * 60)], now)
    expect(send.map((r) => r.id)).toEqual(['2'])
    expect(skip.map((s) => s.row.id).sort()).toEqual(['1', '4'])
  })
  it('keeps polite hours (India time)', () => {
    expect(isUpdateHour(new Date('2026-12-11T03:00:00Z'))).toBe(true) // 8:30 am
    expect(isUpdateHour(new Date('2026-12-11T16:00:00Z'))).toBe(false) // 9:30 pm
  })
})

describe('suggested template', () => {
  it('passes the template checks', () => {
    const p = statusTemplatePayload()
    expect(() => validateTemplatePayload(p)).not.toThrow()
    expect(STATUS_TEMPLATE_BODY.trim().endsWith('}}')).toBe(false)
    expect(STATUS_TEMPLATE_BODY.trim().startsWith('{{')).toBe(false)
  })
})
