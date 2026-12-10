import { describe, expect, it } from 'vitest'

import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'

import { reminderTemplatePayload } from './reminder-template'

describe('suggested payment reminder template', () => {
  it('passes the same checks the CRM runs before sending a template to Meta', () => {
    const payload = reminderTemplatePayload('https://crm.lglright.com/pay/', 'View and pay')
    expect(() => validateTemplatePayload(payload)).not.toThrow()
  })
})
