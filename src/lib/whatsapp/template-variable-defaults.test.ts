import { describe, expect, it } from 'vitest'
import { suggestVariableMappings } from './template-variable-defaults'

describe('suggestVariableMappings', () => {
  it('maps a "Contact Name" sample to the contact name', () => {
    expect(suggestVariableMappings(['1'], ['Contact Name'])).toEqual({
      '1': { type: 'field', value: 'name' },
    })
  })

  it('uses the sample at the variable position', () => {
    expect(suggestVariableMappings(['1', '2'], ['Order 123', 'Customer name'])).toEqual({
      '2': { type: 'field', value: 'name' },
    })
  })

  it('reads named variable keys', () => {
    expect(suggestVariableMappings(['customer_name'], undefined)).toEqual({
      customer_name: { type: 'field', value: 'name' },
    })
  })

  it('does not treat a company or product name as the person', () => {
    expect(suggestVariableMappings(['1', '2'], ['Company Name', 'Product name'])).toEqual({})
  })

  it('maps email and phone samples', () => {
    expect(suggestVariableMappings(['1', '2'], ['Email address', 'Mobile number'])).toEqual({
      '1': { type: 'field', value: 'email' },
      '2': { type: 'field', value: 'phone' },
    })
  })

  it('maps a variable after a greeting to the contact name', () => {
    expect(suggestVariableMappings(['1'], ['Rahul'], 'Hey {{1}},\n\nMissing enquiries?')).toEqual({
      '1': { type: 'field', value: 'name' },
    })
    expect(suggestVariableMappings(['1', '2'], undefined, 'Dear {{1}}, your order {{2}} is ready')).toEqual({
      '1': { type: 'field', value: 'name' },
    })
  })

  it('does not guess from a greeting when the sample is a business', () => {
    expect(suggestVariableMappings(['1'], ['Company Name'], 'Hello {{1}} team')).toEqual({})
    expect(suggestVariableMappings(['1'], ['25 Nov'], 'Your slot on {{1}} is booked')).toEqual({})
  })

  it('leaves ordinary values alone', () => {    expect(suggestVariableMappings(['1'], ['25 November'])).toEqual({})
    expect(suggestVariableMappings(['1'], undefined)).toEqual({})
  })
})
