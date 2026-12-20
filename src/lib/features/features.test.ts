import { describe, expect, it } from 'vitest'

import { cleanSwitches, disabledFeatures, featureForPath } from './features'

describe('featureForPath', () => {
  it('maps pages and APIs to their feature', () => {
    expect(featureForPath('/pipelines')).toBe('pipelines')
    expect(featureForPath('/flows/abc')).toBe('flows')
    expect(featureForPath('/forms')).toBe('flows')
    expect(featureForPath('/api/invoices/123')).toBe('invoices')
    expect(featureForPath('/api/ai/config')).toBe('ai_agent')
  })
  it('lets the longest match win', () => {
    expect(featureForPath('/api/email/campaigns/1')).toBe('email_marketing')
    expect(featureForPath('/api/email/series/1/steps')).toBe('email_marketing')
    expect(featureForPath('/api/email/send')).toBe('email')
    expect(featureForPath('/email-marketing')).toBe('email_marketing')
  })
  it('leaves always-on parts alone', () => {
    for (const p of ['/inbox', '/contacts', '/dashboard', '/settings', '/api/ai/draft', '/api/whatsapp/send', '/emailx']) {
      expect(featureForPath(p)).toBeNull()
    }
  })
})

describe('disabledFeatures', () => {
  it('uses the plan, then the customer override', () => {
    const plan = { flows: false, ai_agent: false, pipelines: false }
    expect(disabledFeatures(plan, {})).toEqual(['pipelines', 'flows', 'ai_agent'])
    expect(disabledFeatures(plan, { pipelines: true, tasks: false })).toEqual(['tasks', 'flows', 'ai_agent'])
    expect(disabledFeatures(null, null)).toEqual([])
  })
  it('cleans unknown keys and values', () => {
    expect(cleanSwitches({ flows: false, nope: false, tasks: 'yes' })).toEqual({ flows: false })
  })
})
