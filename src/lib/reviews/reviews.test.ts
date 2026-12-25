import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: vi.fn() }))
vi.mock('@/lib/notifications/web-push', () => ({ sendPushToAccount: vi.fn() }))

import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'

import { REVIEW_TEMPLATE_BODY, reviewTemplatePayload } from './review-template'
import { cleanReviewUrl, isReviewHour, newReviewToken, normalizeReviewSettings, parseReviewSettings, REVIEW_TOKEN_RE, reviewText } from './reviews'

describe('Google review link', () => {
  it('accepts Google links only, over https', () => {
    expect(cleanReviewUrl('https://g.page/r/CabcXYZ/review')).toBe('https://g.page/r/CabcXYZ/review')
    expect(cleanReviewUrl(' https://search.google.com/local/writereview?placeid=abc ')).toContain('search.google.com')
    expect(cleanReviewUrl('https://www.google.co.in/maps/place/x')).toContain('google.co.in')
    expect(cleanReviewUrl('http://g.page/r/abc/review')).toBeNull()
    expect(cleanReviewUrl('https://evil.example/google.com')).toBeNull()
    expect(cleanReviewUrl('https://google.com.evil.example/')).toBeNull()
    expect(cleanReviewUrl('not a link')).toBeNull()
    expect(cleanReviewUrl(42)).toBeNull()
  })
})

describe('review settings', () => {
  it('refuses switching on without a link', () => {
    expect(parseReviewSettings({ enabled: true, delay_hours: 3 })).toHaveProperty('error')
  })
  it('refuses a link that is not Google and a bad wait', () => {
    expect(parseReviewSettings({ review_url: 'https://example.com', delay_hours: 3 })).toHaveProperty('error')
    expect(parseReviewSettings({ delay_hours: 500 })).toHaveProperty('error')
    expect(parseReviewSettings({ delay_hours: 1.5 })).toHaveProperty('error')
  })
  it('keeps good settings, and drops the language when no template is chosen', () => {
    expect(parseReviewSettings({ enabled: true, review_url: 'https://g.page/r/x/review', delay_hours: 4, template_name: '', template_language: 'en' })).toEqual({
      enabled: true,
      review_url: 'https://g.page/r/x/review',
      delay_hours: 4,
      template_name: null,
      template_language: null,
    })
  })
  it('fills defaults for a missing row', () => {
    expect(normalizeReviewSettings(null)).toEqual({ enabled: false, review_url: null, delay_hours: 3, template_name: null, template_language: null })
  })
})

describe('review helpers', () => {
  it('makes tokens the click link accepts', () => {
    expect(REVIEW_TOKEN_RE.test(newReviewToken())).toBe(true)
    // Tokens made by the database trigger: a uuid without dashes.
    expect(REVIEW_TOKEN_RE.test('3f2a9c1e7b6d4e5f8a9b0c1d2e3f4a5b')).toBe(true)
    expect(REVIEW_TOKEN_RE.test('../../etc')).toBe(false)
  })
  it('sends only between 10 am and 8 pm India time', () => {
    expect(isReviewHour(new Date('2026-12-11T04:30:00Z'))).toBe(true) // 10:00 IST
    expect(isReviewHour(new Date('2026-12-11T14:29:00Z'))).toBe(true) // 19:59 IST
    expect(isReviewHour(new Date('2026-12-11T14:30:00Z'))).toBe(false) // 20:00 IST
    expect(isReviewHour(new Date('2026-12-11T01:00:00Z'))).toBe(false) // 06:30 IST
  })
  it('writes the plain message with the first name and link', () => {
    const text = reviewText('Anu Mathew', 'Legalright', 'https://crm.example/r/abc')
    expect(text).toContain('Hi Anu,')
    expect(text).toContain('Legalright')
    expect(text).toContain('https://crm.example/r/abc')
  })
})

describe('suggested review template', () => {
  it('passes the checks the CRM runs before sending a template to Meta', () => {
    expect(() => validateTemplatePayload(reviewTemplatePayload('https://crm.lglright.com/r/', 'Write a review'))).not.toThrow()
    expect(() => validateTemplatePayload(reviewTemplatePayload('https://crm.lglright.com/r/', 'Write a review', true))).not.toThrow()
  })
  it('asks every customer the same way (no filtering by mood)', () => {
    expect(REVIEW_TEMPLATE_BODY).not.toMatch(/^\{\{|\}\}$/)
    const p = reviewTemplatePayload('https://crm.lglright.com/r/', 'Write a review')
    expect(p.buttons.map((b) => b.type)).toEqual(['QUICK_REPLY', 'URL'])
  })
})

describe('ask any contact for a review', () => {
  it('refuses before the link is added or the switch is on', async () => {
    const { askForReviews } = await import('./reviews')
    const db = (row: Record<string, unknown> | null) =>
      ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) as never
    expect(await askForReviews(db(null), 'acc', ['c1'])).toEqual({
      error: 'Add your Google review link in Settings > Invoices > Google reviews first.',
    })
    expect(await askForReviews(db({ enabled: false, review_url: 'https://g.page/r/x/review' }), 'acc', ['c1'])).toEqual({
      error: 'Switch on "Ask paid customers for a review" in Settings > Invoices > Google reviews first.',
    })
  })
})

describe('service in the review request', () => {
  it('takes the service from the invoice lines', async () => {
    const { serviceFromItems } = await import('./reviews')
    expect(serviceFromItems([{ name: 'GST registration - ABC Pvt Ltd' }])).toBe('GST registration')
    expect(serviceFromItems([{ name: 'GST registration' }, { name: 'Trademark filing (Class 9)' }])).toBe('GST registration and Trademark filing')
    expect(serviceFromItems([{ name: 'Advance payment' }, { name: 'Company incorporation' }])).toBe('Company incorporation')
    expect(serviceFromItems([{ name: 'Payment' }])).toBeNull()
    expect(serviceFromItems(null)).toBeNull()
    const long = serviceFromItems([{ name: 'Annual ROC compliance and secretarial support for private limited companies in Kerala' }])
    expect(long!.length).toBeLessThanOrEqual(60)
  })
  it('names the service in the plain message', async () => {
    const { reviewText } = await import('./reviews')
    expect(reviewText('Anu Mathew', 'Legalright', 'https://x/r/a', 'GST registration')).toContain(
      'thank you for choosing Legalright for your GST registration!',
    )
  })
  it('the service template passes the template checks', async () => {
    const { reviewTemplatePayload } = await import('./review-template')
    const p = reviewTemplatePayload('https://crm.example/r/', 'Leave a review', true)
    expect(p.name).toBe('google_review_service_v2')
    expect(p.body_text.split('\n\n')).toHaveLength(4)
    expect(p.body_text).toContain('for your {{3}}')
    expect(p.sample_values.body).toHaveLength(3)
  })
})

describe('review preview', () => {
  it('fills the template variables in order', async () => {
    const { fillTemplate } = await import('./reviews')
    expect(fillTemplate('Hi {{1}}, thanks for choosing {{2}} for your {{3}}.', ['Binu', 'Legalright', 'GST registration'])).toBe(
      'Hi Binu, thanks for choosing Legalright for your GST registration.',
    )
    expect(fillTemplate('Hi {{1}} {{4}}', ['Binu'])).toBe('Hi Binu {{4}}')
  })
})
