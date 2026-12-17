import { beforeEach, describe, expect, it, vi } from 'vitest'

const send = vi.hoisted(() => vi.fn(async () => ({ messageId: 'm1' })))
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: send }))

import { fillThankYou, sendFormThankYou } from './thank-you'
import { parseFormResponse } from '@/lib/whatsapp/forms'
import { responseLabels, buildFlowJson } from './flow-json'
import { emptyDefinition, DEFAULT_THANK_YOU, type FormDefinition } from './definition'

const answers = [{ key: 'city', label: 'City', value: 'Kochi' }]

describe('fillThankYou', () => {
  it('fills name, form and answers', () => {
    expect(fillThankYou('Hi {{name}}, thanks for {{form}} from {{ City }}.', { contactName: 'Anu', formName: 'GeM', answers }))
      .toBe('Hi Anu, thanks for GeM from Kochi.')
  })
  it('uses a fallback for a missing or stand-in name', () => {
    const v = (contactName: string | null) => ({ contactName, formName: null, answers: [] })
    expect(fillThankYou('Dear {{name}},', v(null))).toBe('Dear Sir/Madam,')
    expect(fillThankYou('Dear {{name|Friend}},', v('Customer'))).toBe('Dear Friend,')
    expect(fillThankYou('Dear {{ name | Friend }},', v('+91 98765 43210'))).toBe('Dear Friend,')
    expect(fillThankYou('Hi {{first_name}}', v('Anu Thomas'))).toBe('Hi Anu')
  })
  it('keeps line breaks and bold, and drops unknown keys', () => {
    expect(fillThankYou('Dear {{name}},\n\n*Thanks*{{nope}}', { contactName: 'Anu', formName: null, answers: [] }))
      .toBe('Dear Anu,\n\n*Thanks*')
  })
})

describe('sendFormThankYou', () => {
  beforeEach(() => send.mockClear())
  const base = { accountId: 'a', conversationId: 'c', contactName: 'Anu', formName: 'GeM', answers }
  it('sends nothing when the message is empty', async () => {
    expect(await sendFormThankYou({} as never, { ...base, template: '  ' })).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
  it('sends the filled text once', async () => {
    expect(await sendFormThankYou({} as never, { ...base, template: 'Thanks {{name}}' })).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0]).toEqual([{}, 'a', expect.objectContaining({ contentText: 'Thanks Anu', messageType: 'text' })])
  })
  it('never throws when sending fails', async () => {
    send.mockRejectedValueOnce(new Error('down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await sendFormThankYou({} as never, { ...base, template: 'Thanks' })).toBe(false)
  })
})

describe('form answers', () => {
  const def: FormDefinition = {
    submitLabel: 'Submit',
    pages: [
      { title: 'One', fields: [
        { key: 'your_name', type: 'short_text', label: 'Your name', required: true },
        { key: 'mobile', type: 'phone', label: 'Mobile', required: true },
      ] },
      { title: 'Two', fields: [{ key: 'agree', type: 'consent', label: 'I agree', required: false }] },
    ],
  }
  it('follow the form order and show consent as Yes', () => {
    const json = JSON.stringify({ agree: true, flow_token: 'x', mobile: '9876543210', your_name: 'Anu' })
    const parsed = parseFormResponse(json, responseLabels(def))
    expect(parsed.answers.map((a) => a.key)).toEqual(['your_name', 'mobile', 'agree'])
    expect(parsed.answers[2].value).toBe('Yes')
  })
  it('checks phone numbers', () => {
    const flow = JSON.stringify(buildFlowJson(def))
    const m = flow.match(/"pattern":"([^"]+)"/)
    expect(m).not.toBeNull()
    const re = new RegExp(JSON.parse(`"${m![1]}"`))
    for (const ok of ['9876543210', '+919876543210', '09876543210', '+971501234567']) expect(re.test(ok)).toBe(true)
    for (const bad of ['123456789', '987654321', '+91987654321', '5876543210']) expect(re.test(bad)).toBe(false)
  })
  it('new forms start with the default thank-you message', () => {
    expect(emptyDefinition().thankYouMessage).toBe(DEFAULT_THANK_YOU)
  })
})
