import { describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'

vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: vi.fn() }))
vi.mock('@/lib/notifications/web-push', () => ({ sendPushToAccount: vi.fn() }))
vi.mock('@/lib/quotations/quotes', () => ({ afterQuoteAccepted: vi.fn(), ensureQuotePdf: vi.fn(), isExpired: vi.fn(), QUOTE_COLUMNS: '' }))
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ resolveConversationByPhone: vi.fn() }))

import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'

import {
  cleanSignerName,
  cleanTemplate,
  deviceSummary,
  fillAgreement,
  newSignToken,
  parseSignaturePng,
  sha256Hex,
  SIGN_TOKEN_RE,
  signRequestText,
} from './esign'
import { renderAgreementPdf, stampSignedPdf } from './pdf'
import { signTemplatePayload } from './sign-template'

// A 1x1 transparent PNG, padded past the minimum size check.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

describe('agreement blanks', () => {
  it('fills known blanks and leaves unknown or empty ones visible', () => {
    const out = fillAgreement('Between {business_name} and {customer_name} for {service}, fee {fee}. {other}', {
      business_name: 'Legalright',
      customer_name: 'Anu',
      service: 'Visa filing',
      fee: '',
    })
    expect(out).toBe('Between Legalright and Anu for Visa filing, fee {fee}. {other}')
  })
  it('checks template name and text', () => {
    expect(cleanTemplate({ name: '  Service  agreement ', body: ' Text \r\n more ' })).toEqual({ name: 'Service agreement', body: 'Text \n more' })
    expect(cleanTemplate({ name: '', body: 'x' })).toHaveProperty('error')
    expect(cleanTemplate({ name: 'x', body: 'y'.repeat(20001) })).toHaveProperty('error')
  })
})

describe('signing input', () => {
  it('makes tokens the page accepts', () => {
    const tok = newSignToken()
    expect(SIGN_TOKEN_RE.test(tok)).toBe(true)
    expect(SIGN_TOKEN_RE.test('short')).toBe(false)
  })
  it('wants a real name', () => {
    expect(cleanSignerName('  Anu   Mathew ')).toBe('Anu Mathew')
    expect(cleanSignerName('A')).toBeNull()
    expect(cleanSignerName('12')).toBeNull()
    expect(cleanSignerName('x'.repeat(101))).toBeNull()
    expect(cleanSignerName(null)).toBeNull()
  })
  it('accepts only a PNG data URL of a sensible size', () => {
    const padded = Buffer.concat([TINY_PNG, Buffer.alloc(200)])
    expect(parseSignaturePng(`data:image/png;base64,${padded.toString('base64')}`)).toBeInstanceOf(Uint8Array)
    expect(parseSignaturePng('data:image/jpeg;base64,AAAA')).toBeNull()
    expect(parseSignaturePng(`data:image/png;base64,${Buffer.alloc(300).toString('base64')}`)).toBeNull()
    expect(parseSignaturePng(`data:image/png;base64,${Buffer.alloc(500 * 1024).toString('base64')}`)).toBeNull()
  })
  it('summarises the device', () => {
    expect(deviceSummary('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36')).toBe('Chrome on Android')
    expect(deviceSummary('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone/iPad')
    expect(deviceSummary(null)).toBeNull()
  })
  it('writes the plain request with the link', () => {
    const text = signRequestText('Anu Mathew', 'Legalright', 'Service agreement', 'https://crm.example/sign/abc')
    expect(text).toContain('Hi Anu,')
    expect(text).toContain('*Service agreement*')
    expect(text).toContain('https://crm.example/sign/abc')
  })
})

describe('signed PDF', () => {
  it('keeps every page and adds a certificate page', async () => {
    const original = await renderAgreementPdf({ business: 'Legalright', title: 'Service agreement', body: 'Clause.\n'.repeat(120), date: '11 December 2026' })
    const pages = (await PDFDocument.load(original)).getPageCount()
    expect(pages).toBeGreaterThan(1)
    const signed = await stampSignedPdf(original, new Uint8Array(TINY_PNG), {
      requestId: '00000000-0000-0000-0000-000000000001',
      title: 'Service agreement',
      business: 'Legalright',
      signerName: 'Anu Mathew',
      signedAt: '2026-12-11T10:00:00Z',
      ip: '203.0.113.5',
      device: 'Chrome on Android',
      docHash: sha256Hex(original),
      phone: '+91 9876543210',
    })
    expect((await PDFDocument.load(signed)).getPageCount()).toBe(pages + 1)
    expect(sha256Hex(original)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('suggested signing template', () => {
  it('passes the checks the CRM runs before sending a template to Meta', () => {
    expect(() => validateTemplatePayload(signTemplatePayload('https://crm.lglright.com/sign/', 'Review and sign'))).not.toThrow()
  })
})
