/**
 * Students for schools, colleges and coaching centres (migration 102).
 *
 * A student belongs to a parent contact (and optionally a second one), so
 * siblings share a parent. Class, section, roll number, admission number
 * and bus route are real fields, so later tools (results, absence alerts,
 * fee schedules, notices) can pick "Class 4 B" or "Route 7".
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { findOrCreateContact } from '@/lib/api/v1/contacts'
import { normalizeStorePhone } from '@/lib/stores/orders'

export type StudentStatus = 'active' | 'left' | 'alumni'
export const STUDENT_STATUSES: StudentStatus[] = ['active', 'left', 'alumni']

export interface Student {
  id: string
  account_id: string
  contact_id: string | null
  second_contact_id: string | null
  name: string
  class_name: string
  section: string
  roll_no: string
  admission_no: string | null
  bus_route: string
  date_of_birth: string | null
  status: StudentStatus
  notes: string
  created_at: string
  updated_at: string
}

export const STUDENT_COLUMNS =
  'id, account_id, contact_id, second_contact_id, name, class_name, section, roll_no, admission_no, bus_route, date_of_birth, status, notes, created_at, updated_at'

/** The editable part of a student. */
export interface StudentInput {
  name: string
  class_name: string
  section: string
  roll_no: string
  admission_no: string | null
  bus_route: string
  date_of_birth: string | null
  status: StudentStatus
  notes: string
  contact_id: string | null
  second_contact_id: string | null
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function text(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

/** "class 4", "Class  4 " → "Class 4". Keeps the school's own wording otherwise. */
export function cleanClassName(v: unknown): string {
  const s = text(v, 40)
  return s.replace(/^class\b/i, 'Class')
}

/** Sections are short labels: "b" → "B", "Rose" stays "Rose". */
export function cleanSection(v: unknown): string {
  const s = text(v, 10)
  return s.length === 1 ? s.toUpperCase() : s
}

export function isValidDate(v: string): boolean {
  if (!DATE_RE.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

/** Validates a student from the form or the API. */
export function parseStudentInput(body: unknown): StudentInput | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>
  const name = text(b.name, 80)
  if (!name) return { error: 'Enter the student\'s name.' }
  const class_name = cleanClassName(b.class_name)
  if (!class_name) return { error: 'Enter the class or course.' }
  const admission = text(b.admission_no, 30)
  const dob = text(b.date_of_birth, 10)
  if (dob && !isValidDate(dob)) return { error: 'Date of birth must be a real date.' }
  const status = STUDENT_STATUSES.includes(b.status as StudentStatus) ? (b.status as StudentStatus) : 'active'
  const contact = typeof b.contact_id === 'string' && UUID_RE.test(b.contact_id) ? b.contact_id : null
  const second = typeof b.second_contact_id === 'string' && UUID_RE.test(b.second_contact_id) ? b.second_contact_id : null
  return {
    name,
    class_name,
    section: cleanSection(b.section),
    roll_no: text(b.roll_no, 20),
    admission_no: admission || null,
    bus_route: text(b.bus_route, 40),
    date_of_birth: dob || null,
    status,
    notes: typeof b.notes === 'string' ? b.notes.trim().slice(0, 500) : '',
    contact_id: contact,
    second_contact_id: second && second !== contact ? second : null,
  }
}

/** "Class 4 B", or just "BCom 2nd year" when there is no section. */
export function classLabel(s: { class_name: string; section: string }): string {
  return s.section ? `${s.class_name} ${s.section}` : s.class_name
}

/** Natural order for classes: LKG, UKG, Class 1 … Class 12, then the rest by name. */
export function classSortKey(name: string): string {
  const n = name.toLowerCase().trim()
  if (/^(pre ?kg|nursery|play ?school)/.test(n)) return '0000'
  if (/^lkg/.test(n)) return '0001'
  if (/^ukg/.test(n)) return '0002'
  const m = n.match(/^(?:class|std|grade|standard)\s*(\d{1,2})\b/)
  if (m) return `01${m[1].padStart(2, '0')}`
  return `9${n}`
}

export function compareStudents(a: Student, b: Student): number {
  return (
    classSortKey(a.class_name).localeCompare(classSortKey(b.class_name)) ||
    a.section.localeCompare(b.section) ||
    (Number(a.roll_no) || 9999) - (Number(b.roll_no) || 9999) ||
    a.roll_no.localeCompare(b.roll_no) ||
    a.name.localeCompare(b.name)
  )
}

// ------------------------------------------------------------
// CSV import
// ------------------------------------------------------------

/** Column headers we understand, with the names schools tend to use. */
const HEADERS: Record<string, keyof ImportRow> = {
  'student name': 'name', student: 'name', name: 'name',
  class: 'class_name', course: 'class_name', standard: 'class_name', std: 'class_name', grade: 'class_name', 'class name': 'class_name',
  section: 'section', division: 'section', div: 'section',
  'roll no': 'roll_no', 'roll number': 'roll_no', roll: 'roll_no',
  'admission no': 'admission_no', 'admission number': 'admission_no', 'adm no': 'admission_no',
  'bus route': 'bus_route', route: 'bus_route', bus: 'bus_route',
  'date of birth': 'date_of_birth', dob: 'date_of_birth',
  'parent name': 'parent_name', parent: 'parent_name', 'father name': 'parent_name', 'mother name': 'parent_name', guardian: 'parent_name',
  'parent phone': 'parent_phone', phone: 'parent_phone', mobile: 'parent_phone', whatsapp: 'parent_phone', 'parent mobile': 'parent_phone',
  'parent email': 'parent_email', email: 'parent_email',
  'second parent phone': 'second_phone', 'second phone': 'second_phone', 'mother phone': 'second_phone', 'other phone': 'second_phone',
}

export interface ImportRow {
  name: string
  class_name: string
  section: string
  roll_no: string
  admission_no: string
  bus_route: string
  date_of_birth: string
  parent_name: string
  parent_phone: string
  parent_email: string
  second_phone: string
}

export const IMPORT_TEMPLATE_CSV =
  'Student name,Class,Section,Roll no,Admission no,Bus route,Date of birth,Parent name,Parent phone,Parent email,Second parent phone\n' +
  'Diya Menon,Class 4,B,12,BPS1042,Route 2,2017-06-14,Priya Menon,9847012345,priya@example.com,\n'

/** Splits one CSV line, honouring quotes. */
function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { out.push(cur); cur = '' }
    else cur += ch
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

/** Day first dates from Indian spreadsheets: 14/06/2017 or 14-06-2017 → 2017-06-14. */
export function normalizeDate(v: string): string {
  const s = v.trim()
  if (!s) return ''
  if (isValidDate(s)) return s
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
    return isValidDate(iso) ? iso : ''
  }
  return ''
}

export function parseStudentCsv(csv: string): { rows: ImportRow[]; error?: string } {
  const lines = csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return { rows: [], error: 'The file has no rows.' }
  const head = splitCsvLine(lines[0]).map((h) => HEADERS[h.toLowerCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim()])
  if (!head.includes('name')) return { rows: [], error: 'Add a "Student name" column.' }
  if (!head.includes('class_name')) return { rows: [], error: 'Add a "Class" column.' }
  const rows: ImportRow[] = []
  for (const line of lines.slice(1, 3001)) {
    const cells = splitCsvLine(line)
    const r: ImportRow = { name: '', class_name: '', section: '', roll_no: '', admission_no: '', bus_route: '', date_of_birth: '', parent_name: '', parent_phone: '', parent_email: '', second_phone: '' }
    head.forEach((key, i) => { if (key && !r[key]) r[key] = cells[i] ?? '' })
    if (!r.name && !r.class_name) continue
    rows.push(r)
  }
  return { rows }
}

export interface ImportResult {
  added: number
  updated: number
  parentsCreated: number
  skipped: { row: number; reason: string }[]
}

/**
 * Adds or updates students from parsed CSV rows. A row with an admission
 * number updates that student; otherwise the same name and class under the
 * same parent is treated as the same student. Parents are found by phone
 * or created.
 */
export async function importStudents(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  rows: ImportRow[]
): Promise<ImportResult> {
  const result: ImportResult = { added: 0, updated: 0, parentsCreated: 0, skipped: [] }
  const parentCache = new Map<string, string>()

  async function parent(phoneRaw: string, name: string, email: string): Promise<string | null | 'bad'> {
    if (!phoneRaw.trim()) return null
    const e164 = normalizeStorePhone(phoneRaw, '91')
    if (!e164) return 'bad'
    const hit = parentCache.get(e164)
    if (hit) return hit
    const cleanEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? email.trim().slice(0, 200) : null
    const { id, created } = await findOrCreateContact(db, accountId, userId, { phone: e164, name: name.trim().slice(0, 100) || null, email: cleanEmail })
    if (created) result.parentsCreated++
    parentCache.set(e164, id)
    return id
  }

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const rowNo = i + 2 // header is row 1
    try {
      const contact = await parent(r.parent_phone, r.parent_name, r.parent_email)
      if (contact === 'bad') { result.skipped.push({ row: rowNo, reason: 'Parent phone is not a valid number.' }); continue }
      const second = await parent(r.second_phone, '', '')
      const input = parseStudentInput({
        name: r.name, class_name: r.class_name, section: r.section, roll_no: r.roll_no, admission_no: r.admission_no,
        bus_route: r.bus_route, date_of_birth: normalizeDate(r.date_of_birth), status: 'active', notes: '',
        contact_id: contact, second_contact_id: second === 'bad' ? null : second,
      })
      if ('error' in input) { result.skipped.push({ row: rowNo, reason: input.error }); continue }

      let existingId: string | null = null
      if (input.admission_no) {
        const { data } = await db.from('students').select('id').eq('account_id', accountId).ilike('admission_no', input.admission_no.replace(/[%_\\]/g, (c) => `\\${c}`)).maybeSingle()
        existingId = (data as { id: string } | null)?.id ?? null
      }
      if (!existingId) {
        let q = db.from('students').select('id').eq('account_id', accountId).eq('name', input.name).eq('class_name', input.class_name)
        q = input.contact_id ? q.eq('contact_id', input.contact_id) : q.is('contact_id', null)
        const { data } = await q.limit(1).maybeSingle()
        existingId = (data as { id: string } | null)?.id ?? null
      }
      const now = new Date().toISOString()
      if (existingId) {
        const patch: Record<string, unknown> = { ...input, updated_at: now }
        // An import never blanks fields it did not have.
        for (const k of ['section', 'roll_no', 'bus_route', 'notes'] as const) if (!input[k]) delete patch[k]
        for (const k of ['admission_no', 'date_of_birth', 'contact_id', 'second_contact_id'] as const) if (input[k] === null) delete patch[k]
        delete patch.status
        const { error } = await db.from('students').update(patch).eq('id', existingId).eq('account_id', accountId)
        if (error) { result.skipped.push({ row: rowNo, reason: 'Could not update this student.' }); continue }
        result.updated++
      } else {
        const { error } = await db.from('students').insert({ ...input, account_id: accountId })
        if (error) {
          result.skipped.push({ row: rowNo, reason: error.code === '23505' ? 'This admission number is already used.' : 'Could not add this student.' })
          continue
        }
        result.added++
      }
    } catch {
      result.skipped.push({ row: rowNo, reason: 'Could not save this row.' })
    }
  }
  return result
}

export async function schoolEnabled(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('school_settings').select('enabled').eq('account_id', accountId).maybeSingle()
  return Boolean((data as { enabled?: boolean } | null)?.enabled)
}

/**
 * The parent for a student typed in by hand: an existing contact id, or a
 * phone (and name) to find or create the contact. Returns the id, null
 * when nothing was given, or an error.
 */
export async function resolveParent(
  db: SupabaseClient,
  accountId: string,
  userId: string,
  contactId: string | null,
  phone: unknown,
  name: unknown
): Promise<string | null | { error: string }> {
  if (typeof phone === 'string' && phone.trim()) {
    const e164 = normalizeStorePhone(phone, '91')
    if (!e164) return { error: 'Parent phone is not a valid number.' }
    const { id } = await findOrCreateContact(db, accountId, userId, { phone: e164, name: text(name, 100) || null })
    return id
  }
  if (!contactId) return null
  const { data } = await db.from('contacts').select('id').eq('id', contactId).eq('account_id', accountId).maybeSingle()
  return data ? contactId : { error: 'Parent contact not found' }
}
