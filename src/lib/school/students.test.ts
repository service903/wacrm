import { describe, expect, it } from 'vitest'

import { classLabel, classSortKey, cleanClassName, cleanSection, normalizeDate, parseStudentCsv, parseStudentInput } from './students'

describe('parseStudentInput', () => {
  it('needs a name and a class', () => {
    expect(parseStudentInput({ class_name: 'Class 4' })).toEqual({ error: expect.any(String) })
    expect(parseStudentInput({ name: 'Diya' })).toEqual({ error: expect.any(String) })
  })
  it('cleans the fields', () => {
    const r = parseStudentInput({ name: '  Diya   Menon ', class_name: 'class 4', section: 'b', admission_no: '', date_of_birth: '2017-06-14', status: 'weird' })
    expect(r).toMatchObject({ name: 'Diya Menon', class_name: 'Class 4', section: 'B', admission_no: null, date_of_birth: '2017-06-14', status: 'active' })
  })
  it('refuses a bad date and drops a second parent equal to the first', () => {
    expect(parseStudentInput({ name: 'A', class_name: 'B', date_of_birth: '2017-02-30' })).toEqual({ error: expect.any(String) })
    const id = '11111111-1111-4111-8111-111111111111'
    expect(parseStudentInput({ name: 'A', class_name: 'B', contact_id: id, second_contact_id: id })).toMatchObject({ contact_id: id, second_contact_id: null })
  })
})

describe('classes', () => {
  it('labels and sorts classes naturally', () => {
    expect(classLabel({ class_name: 'Class 4', section: 'B' })).toBe('Class 4 B')
    expect(classLabel({ class_name: 'BCom 2nd year', section: '' })).toBe('BCom 2nd year')
    const order = ['Class 10', 'UKG', 'BCom', 'Class 2', 'LKG'].sort((a, b) => classSortKey(a).localeCompare(classSortKey(b)))
    expect(order).toEqual(['LKG', 'UKG', 'Class 2', 'Class 10', 'BCom'])
    expect(cleanClassName('CLASS  7')).toBe('Class 7')
    expect(cleanSection('rose')).toBe('rose')
  })
})

describe('CSV import', () => {
  it('reads day first dates', () => {
    expect(normalizeDate('14/06/2017')).toBe('2017-06-14')
    expect(normalizeDate('2017-06-14')).toBe('2017-06-14')
    expect(normalizeDate('31/02/2017')).toBe('')
  })
  it('maps common headers and quoted cells', () => {
    const csv = '\uFEFFStudent Name,Std,Div,Roll No,Mobile,Father Name\r\n"Menon, Diya",Class 4,B,12,9847012345,Priya\r\n,,,,,\r\n'
    const { rows, error } = parseStudentCsv(csv)
    expect(error).toBeUndefined()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ name: 'Menon, Diya', class_name: 'Class 4', section: 'B', roll_no: '12', parent_phone: '9847012345', parent_name: 'Priya' })
  })
  it('needs name and class columns', () => {
    expect(parseStudentCsv('Phone\n123\n').error).toBeTruthy()
    expect(parseStudentCsv('Name\nDiya\n').error).toBeTruthy()
  })
})
