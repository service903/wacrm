import { describe, expect, it } from 'vitest'

import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'

import { SUMMARY_TEMPLATE_BODY, SUMMARY_TEMPLATE_SAMPLES, summaryTemplatePayload } from './summary-template'

describe('daily summary template', () => {
  it('passes the checks the CRM runs before sending a template to Meta', () => {
    expect(() => validateTemplatePayload(summaryTemplatePayload('https://crm.lglright.com/dashboard', 'Open the CRM'))).not.toThrow()
  })
  it('has a sample for every variable', () => {
    const vars = new Set(SUMMARY_TEMPLATE_BODY.match(/\{\{\d+\}\}/g))
    expect(vars.size).toBe(SUMMARY_TEMPLATE_SAMPLES.length)
  })
})
