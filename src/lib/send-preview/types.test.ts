import { describe, expect, it } from 'vitest'

import { fillTemplate } from './types'

describe('fillTemplate', () => {
  it('puts values in place of numbered spaces', () => {
    expect(fillTemplate('Hi {{1}}, invoice {{2}} is due.', ['Asha', 'LR/1'])).toBe('Hi Asha, invoice LR/1 is due.')
  })
  it('leaves a space with no value as it is', () => {
    expect(fillTemplate('Hi {{1}} from {{2}}', ['Asha'])).toBe('Hi Asha from {{2}}')
    expect(fillTemplate('Hi {{1}}', [''])).toBe('Hi {{1}}')
  })
  it('copes with no text', () => {
    expect(fillTemplate(null, ['x'])).toBe('')
  })
})
