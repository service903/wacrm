import { describe, expect, it } from 'vitest'

import type { MessageTemplate, TemplateButton } from '@/types'
import { buildSendComponents } from './template-send-builder'
import { validateButtons } from './template-validators'
import { buildMetaTemplatePayload } from './template-components'
import { flowIdFromToken } from './forms'

const flow: TemplateButton = { type: 'FLOW', text: 'Open form', flow_id: '1234567890' }

describe('form button in templates', () => {
  it('is sent with a token that ties answers to the form', () => {
    const template = { buttons: [flow], body_text: 'Dear customer', header_type: null } as unknown as MessageTemplate
    const comps = buildSendComponents(template, {})
    const btn = comps.find((c) => c.type === 'button') as { sub_type: string; parameters: { action: { flow_token: string } }[] }
    expect(btn.sub_type).toBe('flow')
    expect(flowIdFromToken(btn.parameters[0].action.flow_token)).toBe('1234567890')
  })
  it('needs a form and allows only one', () => {
    expect(() => validateButtons([flow])).not.toThrow()
    expect(() => validateButtons([{ ...flow, flow_id: '' }])).toThrow()
    expect(() => validateButtons([flow, flow])).toThrow()
  })
  it('is created as a FLOW button opening the first screen', () => {
    const payload = JSON.stringify(
      buildMetaTemplatePayload({ name: 'x', category: 'UTILITY', language: 'en', body_text: 'Hi', buttons: [flow] } as never),
    )
    expect(payload).toContain('"type":"FLOW"')
    expect(payload).toContain('"flow_id":"1234567890"')
    expect(payload).toContain('"navigate_screen"')
  })
})

import { documentFilename } from './template-send-builder'

describe('document header file name', () => {
  it('names the PDF from its link so WhatsApp does not show "Untitled"', () => {
    expect(
      documentFilename(
        'https://x.supabase.co/storage/v1/object/public/chat-media/account-1/1734500000000-Legalright_CRM_Partner_Program.pdf',
      ),
    ).toBe('Legalright CRM Partner Program.pdf')
    expect(documentFilename('')).toBeUndefined()
  })
})
