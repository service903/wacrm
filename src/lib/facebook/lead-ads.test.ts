import { describe, expect, it } from 'vitest'

import { humanizeLeadField, leadContactDetails, parseFieldData, parseLeadgenWebhook } from './lead-ads'

describe('parseLeadgenWebhook', () => {
  it('reads every lead in a page webhook', () => {
    expect(
      parseLeadgenWebhook({
        object: 'page',
        entry: [
          {
            id: '153125381133',
            time: 1438292065,
            changes: [
              {
                field: 'leadgen',
                value: { leadgen_id: 123123123, page_id: '123123123', form_id: '12312312', ad_id: '1', created_time: 1440120384 },
              },
              { field: 'feed', value: {} },
            ],
          },
        ],
      }),
    ).toEqual([{ leadgenId: '123123123', pageId: '123123123', formId: '12312312', adId: '1' }])
  })
  it('ignores WhatsApp webhooks and bad ids', () => {
    expect(parseLeadgenWebhook({ object: 'whatsapp_business_account', entry: [] })).toEqual([])
    expect(
      parseLeadgenWebhook({ object: 'page', entry: [{ changes: [{ field: 'leadgen', value: { leadgen_id: '../x', page_id: '1' } }] }] }),
    ).toEqual([])
  })
})

describe('lead answers', () => {
  const fields = parseFieldData([
    { name: 'full_name', values: ['Anu Thomas'] },
    { name: 'phone_number', values: ['+919000000000'] },
    { name: 'email', values: ['anu@example.com'] },
    { name: 'which_service_do_you_need?', values: ['Company registration'] },
    { name: 'broken', values: 'x' },
  ])

  it('labels answers and finds the contact details', () => {
    expect(fields.map((f) => f.label)).toEqual([
      'Full name',
      'Phone number',
      'Email',
      'Which service do you need?',
      'Broken',
    ])
    expect(leadContactDetails(fields)).toEqual({
      name: 'Anu Thomas',
      phone: '+919000000000',
      email: 'anu@example.com',
    })
  })

  it('joins first and last name when there is no full name', () => {
    expect(
      leadContactDetails(
        parseFieldData([
          { name: 'first_name', values: ['Anu'] },
          { name: 'last_name', values: ['Thomas'] },
          { name: 'whatsapp_number', values: ['9000000000'] },
        ]),
      ),
    ).toEqual({ name: 'Anu Thomas', phone: '9000000000', email: null })
    expect(humanizeLeadField('budget')).toBe('Budget')
  })
})
