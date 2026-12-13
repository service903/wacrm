import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/whatsapp/send-message', () => ({ sendMessageToConversation: vi.fn() }))

import { validateInteractivePayload } from '@/lib/whatsapp/interactive'

import { normalizeChecklistSettings } from './checklists'
import { buildDocumentPicker, docReplyId, filedText, parseDocReplyId } from './chat-filing'

const MSG = '11111111-1111-4111-8111-111111111111'
const ITEM = '22222222-2222-4222-8222-222222222222'

describe('document reply ids', () => {
  it('round trips a message and item', () => {
    expect(parseDocReplyId(docReplyId(MSG, ITEM))).toEqual({ messageId: MSG, itemId: ITEM })
  })
  it('reads "Something else" and refuses junk', () => {
    expect(parseDocReplyId(`doc:${MSG}:x`)).toEqual({ messageId: MSG, itemId: null })
    expect(parseDocReplyId('doc:abc:def')).toBeNull()
    expect(parseDocReplyId(`qt:${MSG}:${ITEM}`)).toBeNull()
    expect(parseDocReplyId(null)).toBeNull()
  })
})

describe('buildDocumentPicker', () => {
  it('lists missing documents plus "Something else", within WhatsApp limits', () => {
    const pending = Array.from({ length: 14 }, (_, i) => ({
      itemId: ITEM.slice(0, -2) + String(i).padStart(2, '0'),
      label: i === 0 ? 'Rent agreement or electricity bill of the business premises' : `Doc ${i}`,
      listName: 'GST registration',
    }))
    const p = buildDocumentPicker(MSG, pending)!
    expect(validateInteractivePayload(p)).toEqual({ ok: true })
    const rows = p.sections[0].rows
    expect(rows).toHaveLength(10)
    expect(rows[9]).toEqual({ id: `doc:${MSG}:x`, title: 'Something else' })
    expect(rows[0].title.length).toBeLessThanOrEqual(24)
    expect(rows[0].description).toBe('Rent agreement or electricity bill of the business premises')
    expect(rows[1].description).toBe('GST registration')
  })
  it('asks nothing when nothing is missing', () => {
    expect(buildDocumentPicker(MSG, [])).toBeNull()
  })
})

describe('filedText', () => {
  it('lists what is still needed, or says it is complete', () => {
    expect(filedText('PAN card', ['Aadhaar card', 'Photo'])).toBe(
      'Thank you! We have saved your PAN card.\n\nStill needed: Aadhaar card and Photo.',
    )
    expect(filedText('Photo', [])).toContain('That is everything we need')
  })
})

describe('ask_on_file setting', () => {
  it('is on unless switched off', () => {
    expect(normalizeChecklistSettings(null).ask_on_file).toBe(true)
    expect(normalizeChecklistSettings({ ask_on_file: false }).ask_on_file).toBe(false)
  })
})
