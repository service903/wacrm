import { describe, expect, it } from 'vitest'
import { describeRejectedWebhook } from './rejected-webhook'

const body = JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: '1234567890',
      changes: [
        {
          field: 'messages',
          value: {
            metadata: { phone_number_id: '9876543210', display_phone_number: '15550001111' },
            contacts: [{ profile: { name: 'Private Person' }, wa_id: '15552223333' }],
            messages: [{ from: '15552223333', text: { body: 'secret text' } }],
          },
        },
      ],
    },
  ],
})

describe('describeRejectedWebhook', () => {
  it('names the sender without content, customer details or the signature', () => {
    const signature = 'sha256=' + 'a'.repeat(64)
    const out = describeRejectedWebhook(
      body,
      new Headers({
        'x-hub-signature-256': signature,
        'cf-worker': 'example.workers.dev',
        'user-agent': 'facebookexternalua',
      }),
    )
    expect(out).toMatchObject({
      signature: 'mismatch',
      cfWorker: 'example.workers.dev',
      wabaIds: ['1234567890'],
      phoneNumberIds: ['9876543210'],
      fields: ['messages'],
    })
    const logged = JSON.stringify(out)
    for (const hidden of ['secret text', 'Private Person', '15552223333', '15550001111', signature]) {
      expect(logged).not.toContain(hidden)
    }
  })

  it('tells a missing signature from a malformed one', () => {
    expect(describeRejectedWebhook('{}', new Headers()).signature).toBe('missing')
    expect(
      describeRejectedWebhook('{}', new Headers({ 'x-hub-signature-256': 'nope' })).signature,
    ).toBe('malformed')
  })

  it('survives hostile or broken bodies and drops unexpected values', () => {
    expect(describeRejectedWebhook('not json', new Headers()).validJson).toBe(false)
    for (const raw of ['null', '[]', '{"entry":[null,{"changes":[null]}]}']) {
      expect(describeRejectedWebhook(raw, new Headers()).wabaIds).toEqual([])
    }
    const out = describeRejectedWebhook(
      JSON.stringify({ object: 'Hi\nthere', entry: [{ id: 'free text', changes: [{ field: 'A b' }] }] }),
      new Headers(),
    )
    expect(out).toMatchObject({ object: null, wabaIds: [], fields: [] })
  })
})
