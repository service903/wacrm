import { describe, expect, it } from 'vitest'

import { validateTemplatePayload } from '@/lib/whatsapp/template-validators'

import {
  cleanItems,
  documentFileName,
  joinLabels,
  normalizeChecklistSettings,
  parseChecklist,
  parseChecklistSettings,
  pendingItems,
  progress,
  reminderDue,
  requestText,
  sniffDocType,
} from './checklists'
import { DOCS_TEMPLATE_BODY, docsTemplatePayload } from './request-template'

describe('lists', () => {
  it('cleans items', () => {
    expect(cleanItems(['PAN card', ' pan  CARD ', '', { label: 'Photo', required: false }])).toEqual([
      { label: 'PAN card', required: true },
      { label: 'Photo', required: false },
    ])
    expect(cleanItems([])).toBeNull()
    expect(cleanItems(Array.from({ length: 31 }, (_, i) => `D${i}`))).toBeNull()
  })
  it('needs a name and documents', () => {
    expect(parseChecklist({ name: 'GST', items: ['PAN'] })).toEqual({ name: 'GST', items: [{ label: 'PAN', required: true }] })
    expect('error' in parseChecklist({ name: '', items: ['PAN'] })).toBe(true)
    expect('error' in parseChecklist({ name: 'GST', items: [] })).toBe(true)
  })
  it('reads settings with safe defaults', () => {
    expect(normalizeChecklistSettings(null)).toEqual({ reminders_enabled: false, gap_days: 3, max_reminders: 4, template_name: null, template_language: null, ask_on_file: true })
    expect('error' in parseChecklistSettings({ gap_days: 0, max_reminders: 3 })).toBe(true)
    expect(parseChecklistSettings({ reminders_enabled: true, gap_days: 2, max_reminders: 5, template_name: 'document_request', template_language: 'en' })).toEqual({
      reminders_enabled: true,
      gap_days: 2,
      max_reminders: 5,
      template_name: 'document_request',
      template_language: 'en',
      ask_on_file: true,
    })
  })
})

describe('progress', () => {
  const items = [
    { label: 'PAN', status: 'received' as const, required: true },
    { label: 'Aadhaar', status: 'rejected' as const, required: true },
    { label: 'Photo', status: 'missing' as const, required: true },
    { label: 'Extra', status: 'missing' as const, required: false },
  ]
  it('counts only required documents', () => {
    expect(progress(items)).toEqual({ done: 1, total: 3 })
    expect(pendingItems(items).map((i) => i.label)).toEqual(['Aadhaar', 'Photo'])
  })
  it('joins names', () => {
    expect(joinLabels(['A'])).toBe('A')
    expect(joinLabels(['A', 'B', 'C'])).toBe('A, B and C')
    expect(joinLabels(['A', 'B', 'C', 'D'], 2)).toBe('A, B and 2 more')
  })
})

describe('reminders', () => {
  const now = new Date('2026-12-11T06:00:00Z')
  const base = { requested_at: '2026-12-08T06:00:00Z', last_reminder_at: '2026-12-08T06:00:00Z', reminders_sent: 0, reminders_paused: false, completed_at: null }
  const s = { gap_days: 3, max_reminders: 2 }
  it('is due after the gap', () => {
    expect(reminderDue(base, s, now)).toBe(true)
    expect(reminderDue({ ...base, last_reminder_at: '2026-12-10T06:00:00Z' }, s, now)).toBe(false)
  })
  it('stops when done, paused, not requested or at the maximum', () => {
    expect(reminderDue({ ...base, completed_at: 'x' }, s, now)).toBe(false)
    expect(reminderDue({ ...base, reminders_paused: true }, s, now)).toBe(false)
    expect(reminderDue({ ...base, requested_at: null }, s, now)).toBe(false)
    expect(reminderDue({ ...base, reminders_sent: 2 }, s, now)).toBe(false)
  })
  it('writes the message', () => {
    const text = requestText({ name: 'Anu Thomas', dealTitle: 'GST registration', missing: ['PAN card', 'Photo'], link: 'https://crm.example/docs/abc', business: 'Legalright', reminder: true })
    expect(text).toContain('Hi Anu, a gentle reminder')
    expect(text).toContain('• PAN card\n• Photo')
    expect(text).toContain('https://crm.example/docs/abc')
  })
})

describe('files', () => {
  it('recognises PDFs and photos by their bytes', () => {
    expect(sniffDocType(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe('application/pdf')
    expect(sniffDocType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(sniffDocType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('image/png')
    const heic = new Uint8Array(12)
    heic.set([0x66, 0x74, 0x79, 0x70], 4)
    heic.set([...'heic'].map((c) => c.charCodeAt(0)), 8)
    expect(sniffDocType(heic)).toBe('image/heic')
    expect(sniffDocType(new TextEncoder().encode('<html><script>'))).toBeNull()
    expect(sniffDocType(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]))).toBeNull()
  })
  it('names the stored file after the document', () => {
    expect(documentFileName('PAN card', 'application/pdf', 'scan.pdf')).toBe('PAN card - scan.pdf')
    expect(documentFileName('Photo', 'image/jpeg', 'IMG.png')).toBe('Photo.jpg')
  })
})

describe('suggested template', () => {
  it('passes the template checks', () => {
    expect(() => validateTemplatePayload(docsTemplatePayload('https://crm.example/docs/', 'Upload documents'))).not.toThrow()
    expect(DOCS_TEMPLATE_BODY.trim().endsWith('}}')).toBe(false)
    expect(DOCS_TEMPLATE_BODY.trim().endsWith('}}.')).toBe(false)
  })
})
