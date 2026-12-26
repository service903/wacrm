/**
 * Exam marks (migration 103): the parts that are safe in the browser.
 * Reading a marks sheet, grades, and the suggested WhatsApp template.
 */

export interface Subject {
  name: string
  max: number
}

export interface Mark {
  name: string
  /** null = absent. */
  marks: number | null
  max: number
}

export const EXAM_TEMPLATE_NAME = 'exam_result'

/**
 * Variables, in order: 1 parent's first name, 2 exam name, 3 student name,
 * 4 the total ("412 / 500, 82.4%, grade A2"), 5 school name. The button
 * opens the progress card. The body must not start or end with a variable.
 */
export const EXAM_TEMPLATE_BODY =
  'Dear {{1}},\n\nThe {{2}} results of {{3}} are ready. Total: {{4}}.\n\nSent by {{5}}.\n\nTap the button below to see the full progress card.'

export const EXAM_TEMPLATE_SAMPLES = ['Priya', 'Term 1 examination', 'Diya Menon', '412 / 500, 82.4%, grade A2', 'Brightwood Public School']

/** The template as sent to /api/whatsapp/templates/submit. */
export function examTemplatePayload(cardBase: string, buttonText: string) {
  return {
    name: EXAM_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: EXAM_TEMPLATE_BODY,
    sample_values: { body: EXAM_TEMPLATE_SAMPLES },
    buttons: [
      {
        type: 'URL' as const,
        text: buttonText,
        url: `${cardBase}{{1}}`,
        example: `${cardBase}x7Kq2mVb9TzR4LwPa1NcYe`,
      },
    ],
  }
}

/** The CBSE nine point scale, used by most Indian schools. */
const GRADES: [number, string][] = [
  [91, 'A1'], [81, 'A2'], [71, 'B1'], [61, 'B2'], [51, 'C1'], [41, 'C2'], [33, 'D'], [0, 'E'],
]

export function gradeFor(percent: number): string {
  for (const [min, g] of GRADES) if (percent >= min) return g
  return 'E'
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Total, maximum, percent and grade. Absent papers count as 0 out of their maximum. */
export function summarize(marks: Mark[]): { total: number; max_total: number; percent: number; grade: string } {
  const total = round2(marks.reduce((s, m) => s + (m.marks ?? 0), 0))
  const max_total = round2(marks.reduce((s, m) => s + m.max, 0))
  const percent = max_total > 0 ? round2((total / max_total) * 100) : 0
  return { total, max_total, percent, grade: max_total > 0 ? gradeFor(percent) : '' }
}

/** "412 / 500, 82.4%, grade A2" for the WhatsApp message. */
export function totalLine(r: { total: number; max_total: number; percent: number; grade: string }): string {
  const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1).replace(/\.0$/, ''))
  return `${n(Number(r.total))} / ${n(Number(r.max_total))}, ${Number(r.percent).toFixed(1).replace(/\.0$/, '')}%${r.grade ? `, grade ${r.grade}` : ''}`
}

// ------------------------------------------------------------
// The marks sheet
// ------------------------------------------------------------

/** Columns that say who the student is, not a subject. */
const ID_HEADERS: Record<string, 'admission_no' | 'class_name' | 'section' | 'roll_no' | 'name' | 'remarks' | 'ignore'> = {
  'admission no': 'admission_no', 'admission number': 'admission_no', 'adm no': 'admission_no',
  class: 'class_name', std: 'class_name', standard: 'class_name', grade: 'class_name', course: 'class_name', 'class name': 'class_name',
  section: 'section', division: 'section', div: 'section',
  'roll no': 'roll_no', 'roll number': 'roll_no', roll: 'roll_no',
  'student name': 'name', student: 'name', name: 'name',
  remarks: 'remarks', remark: 'remarks', 'teacher remarks': 'remarks', comments: 'remarks',
  total: 'ignore', percentage: 'ignore', percent: 'ignore', '%': 'ignore', result: 'ignore', rank: 'ignore',
  'parent phone': 'ignore', phone: 'ignore', mobile: 'ignore', 'parent name': 'ignore',
}

export interface SheetRow {
  admission_no: string
  class_name: string
  section: string
  roll_no: string
  name: string
  remarks: string
  marks: Mark[]
  /** Row number in the file (header is 1). */
  row: number
}

export interface Sheet {
  subjects: Subject[]
  rows: SheetRow[]
  error?: string
}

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

/** "Maths (50)", "Maths/50", "Maths - 50" → { Maths, 50 }; plain "Maths" uses the default. */
export function parseSubjectHeader(h: string, defaultMax: number): Subject | null {
  const s = h.replace(/\s+/g, ' ').trim()
  if (!s) return null
  const m = s.match(/^(.*?)[\s]*(?:\((\d{1,4})\)|\/\s*(\d{1,4})|-\s*(\d{1,4}))$/)
  if (m && m[1].trim()) {
    const max = Number(m[2] ?? m[3] ?? m[4])
    if (max > 0) return { name: m[1].trim().slice(0, 40), max }
  }
  return { name: s.slice(0, 40), max: defaultMax }
}

/** "78", "78.5" → number; "AB", "A", "Absent", "-" → null (absent); "" → undefined (no paper). */
export function parseMark(v: string): number | null | undefined | 'bad' {
  const s = v.trim()
  if (!s) return undefined
  if (/^(ab|a|absent|-|na)$/i.test(s)) return null
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return 'bad'
  return Number(s)
}

export function normHeader(h: string): string {
  return h.toLowerCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Reads a marks sheet: student columns, then one column per subject. */
export function parseMarksCsv(csv: string, defaultMax = 100): Sheet {
  const lines = csv.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.replace(/,/g, '').trim())
  if (lines.length < 2) return { subjects: [], rows: [], error: 'The file has no rows.' }
  const head = splitCsvLine(lines[0])
  const roles: ({ kind: 'id'; key: string } | { kind: 'subject'; index: number } | null)[] = []
  const subjects: Subject[] = []
  const idKeys = new Set<string>()
  for (const h of head) {
    const key = ID_HEADERS[normHeader(h)]
    if (key === 'ignore') roles.push(null)
    else if (key) { roles.push({ kind: 'id', key }); idKeys.add(key) }
    else {
      const subject = parseSubjectHeader(h, defaultMax)
      if (!subject) { roles.push(null); continue }
      if (subjects.some((x) => x.name.toLowerCase() === subject.name.toLowerCase())) return { subjects: [], rows: [], error: `The subject "${subject.name}" appears twice.` }
      roles.push({ kind: 'subject', index: subjects.length })
      subjects.push(subject)
    }
  }
  if (subjects.length === 0) return { subjects: [], rows: [], error: 'Add one column for each subject, for example "Maths (100)".' }
  if (subjects.length > 20) return { subjects: [], rows: [], error: 'At most 20 subjects.' }
  const canFind = idKeys.has('admission_no') || (idKeys.has('class_name') && (idKeys.has('roll_no') || idKeys.has('name')))
  if (!canFind) return { subjects: [], rows: [], error: 'Add an "Admission no" column, or "Class" with "Roll no" or "Student name", so each row can be matched to a student.' }

  const rows: SheetRow[] = []
  for (let li = 1; li < lines.length && li <= 3000; li++) {
    const cells = splitCsvLine(lines[li])
    const r: SheetRow = { admission_no: '', class_name: '', section: '', roll_no: '', name: '', remarks: '', marks: [], row: li + 1 }
    const marks: (number | null | undefined)[] = []
    let bad = ''
    roles.forEach((role, i) => {
      const v = cells[i] ?? ''
      if (!role) return
      if (role.kind === 'id') (r as unknown as Record<string, string>)[role.key] = v.slice(0, role.key === 'remarks' ? 300 : 80)
      else {
        const m = parseMark(v)
        if (m === 'bad') bad = `"${v}" is not a mark for ${subjects[role.index].name}.`
        else if (typeof m === 'number' && m > subjects[role.index].max) bad = `${m} is more than ${subjects[role.index].max} for ${subjects[role.index].name}.`
        else marks[role.index] = m
      }
    })
    if (bad) return { subjects: [], rows: [], error: `Row ${li + 1}: ${bad}` }
    r.marks = subjects.flatMap((s, i) => (marks[i] === undefined ? [] : [{ name: s.name, marks: marks[i] as number | null, max: s.max }]))
    rows.push(r)
  }
  return { subjects, rows }
}

export const EXAM_SAMPLE_CSV =
  'Admission no,Class,Section,Roll no,Student name,English (100),Maths (100),Science (100),Social (100),Malayalam (50),Remarks\n' +
  'BPS1042,Class 4,B,12,Diya Menon,88,92,79,85,44,Very good. Keep reading every day.\n' +
  'BPS1043,Class 4,B,13,Arjun Nair,71,AB,68,74,39,Missed the maths paper.\n'
