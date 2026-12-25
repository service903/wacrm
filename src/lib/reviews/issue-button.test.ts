import { describe, expect, it } from 'vitest'

import { ISSUE_BUTTON_TEXT, OLD_ISSUE_BUTTON_TEXT } from './review-template'
import { isIssueTap } from './reviews'

describe('private feedback button', () => {
  it('fits the WhatsApp button limit', () => {
    expect(ISSUE_BUTTON_TEXT.length).toBeLessThanOrEqual(25)
  })

  it('answers taps on the new button and on messages sent earlier', () => {
    expect(isIssueTap(ISSUE_BUTTON_TEXT.toLowerCase())).toBe(true)
    expect(isIssueTap(OLD_ISSUE_BUTTON_TEXT.toLowerCase())).toBe(true)
    expect(isIssueTap('something wasn\u2019t right')).toBe(true)
    expect(isIssueTap('write a review')).toBe(false)
  })
})
