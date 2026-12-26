/**
 * Absence alerts (migration 104): the parts that are safe in the browser.
 */

export const ABSENCE_TEMPLATE_NAME = 'absence_alert'

/**
 * Variables, in order: 1 parent's first name, 2 student name, 3 school
 * name, 4 the date. No button: the parent can reply in the chat.
 */
export const ABSENCE_TEMPLATE_BODY =
  'Dear {{1}},\n\n{{2}} was marked absent at {{3}} on {{4}}.\n\nIf you were not aware of this, please reply to this message or call the school office.'

export const ABSENCE_TEMPLATE_SAMPLES = ['Priya', 'Diya Menon', 'Brightwood Public School', '15 December 2026']

export function absenceTemplatePayload() {
  return {
    name: ABSENCE_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: ABSENCE_TEMPLATE_BODY,
    sample_values: { body: ABSENCE_TEMPLATE_SAMPLES },
  }
}

/** "2026-12-15" → "15 December 2026". */
export function longDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** Today in India as YYYY-MM-DD. */
export function todayInIndia(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10)
}

const ID_HEADERS: Record<string, 'admission_no' | 'class_name' | 'section' | 'roll_no' | 'name'> = {
  'admission no': 'admission_no', 'admission number': 'admission_no', 'adm no': 'admission_no',
  class: 'class_name', std: 'class_name', standard: 'class_name', grade: 'class_name', course: 'class_name', 'class name': 'class_name',
  section: 'section', division: 'section', div: 'section',
  'roll no': 'roll_no', 'roll number': 'roll_no', roll: 'roll_no',
  'student name': 'name', student: 'name', name: 'name',
}

export interface AbsentRow {
  admission_no: string
  class_name: string
  section: string
  roll_no: string
  name: string
  remarks: string
  marks: never[]
  row: number
}

/** A list of absent students from the school's own software. */
export function parseAbsentCsv(csv: string): { rows: AbsentRow[]; error?: string } {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.replace(/,/g, '').trim())
  if (lines.length < 2) return { rows: [], error: 'The file has no rows.' }
  const head = lines[0].split(',').map((h) => ID_HEADERS[h.toLowerCase().replace(/[._"]/g, ' ').replace(/\s+/g, ' ').trim()])
  const has = (k: string) => head.includes(k as never)
  if (!has('admission_no') && !(has('class_name') && (has('roll_no') || has('name')))) {
    return { rows: [], error: 'Add an "Admission no" column, or "Class" with "Roll no" or "Student name".' }
  }
  const rows: AbsentRow[] = []
  for (let i = 1; i < lines.length && i <= 3000; i++) {
    const cells = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim())
    const r: AbsentRow = { admission_no: '', class_name: '', section: '', roll_no: '', name: '', remarks: '', marks: [], row: i + 1 }
    head.forEach((k, j) => { if (k) r[k] = (cells[j] ?? '').slice(0, 80) })
    rows.push(r)
  }
  return { rows }
}
