import { describe, expect, it } from 'vitest'

import { EXAM_SAMPLE_CSV, EXAM_TEMPLATE_BODY, gradeFor, parseMark, parseMarksCsv, parseSubjectHeader, summarize, totalLine } from './marks'
import { matchRows } from './results'

describe('marks', () => {
  it('grades on the CBSE scale', () => {
    expect([95, 91, 85, 72, 61, 55, 45, 33, 20].map(gradeFor)).toEqual(['A1', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D', 'E'])
  })
  it('reads subject headers and marks', () => {
    expect(parseSubjectHeader('Malayalam (50)', 100)).toEqual({ name: 'Malayalam', max: 50 })
    expect(parseSubjectHeader('Maths/80', 100)).toEqual({ name: 'Maths', max: 80 })
    expect(parseSubjectHeader('Science', 100)).toEqual({ name: 'Science', max: 100 })
    expect(parseMark('78.5')).toBe(78.5)
    expect(parseMark('AB')).toBeNull()
    expect(parseMark('')).toBeUndefined()
    expect(parseMark('seventy')).toBe('bad')
  })
  it('sums with absent papers as 0', () => {
    const s = summarize([{ name: 'A', marks: 80, max: 100 }, { name: 'B', marks: null, max: 50 }])
    expect(s).toEqual({ total: 80, max_total: 150, percent: 53.33, grade: 'C1' })
    expect(totalLine(s)).toBe('80 / 150, 53.3%, grade C1')
  })
  it('parses the sample sheet', () => {
    const sheet = parseMarksCsv(EXAM_SAMPLE_CSV)
    expect(sheet.error).toBeUndefined()
    expect(sheet.subjects.map((s) => s.max)).toEqual([100, 100, 100, 100, 50])
    expect(sheet.rows).toHaveLength(2)
    expect(sheet.rows[1].marks.find((m) => m.name === 'Maths')?.marks).toBeNull()
    expect(sheet.rows[0].remarks).toMatch(/Keep reading/)
  })
  it('refuses marks above the maximum and sheets without a student column', () => {
    expect(parseMarksCsv('Admission no,Maths (50)\nX1,60\n').error).toMatch(/more than 50/)
    expect(parseMarksCsv('Maths\n50\n').error).toBeTruthy()
  })
  it('template body does not start or end with a variable', () => {
    expect(EXAM_TEMPLATE_BODY.trim().startsWith('{{')).toBe(false)
    expect(/\}\}\W*$/.test(EXAM_TEMPLATE_BODY)).toBe(false)
  })
})

describe('matchRows', () => {
  const students = [
    { id: 's1', name: 'Diya Menon', class_name: 'Class 4', section: 'B', roll_no: '12', admission_no: 'BPS1042', contact_id: 'c1' },
    { id: 's2', name: 'Arjun Nair', class_name: 'Class 4', section: 'B', roll_no: '13', admission_no: null, contact_id: 'c2' },
  ]
  const row = (o: Partial<Parameters<typeof matchRows>[1][0]>) => ({ admission_no: '', class_name: '', section: '', roll_no: '', name: '', remarks: '', marks: [{ name: 'M', marks: 1, max: 10 }], row: 2, ...o })
  it('matches by admission no, roll, then name, and flags the rest', () => {
    const r = matchRows(students, [
      row({ admission_no: 'bps1042' }),
      row({ class_name: 'class 4', section: 'b', roll_no: '13', row: 3 }),
      row({ class_name: 'Class 4', section: 'B', name: 'Diya Menon', row: 4 }),
      row({ admission_no: 'NOPE', row: 5 }),
    ])
    expect(r.matched.map((m) => m.student_id)).toEqual(['s1', 's2'])
    expect(r.unmatched.map((u) => u.row)).toEqual([4, 5])
  })
})
