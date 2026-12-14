import { describe, expect, it } from 'vitest'
import readXlsx from 'read-excel-file/node'

import { buildXlsx, cellText, fileToCsv, parseCsvText, rowsToCsvText, SheetError } from './sheets'

describe('sheets', () => {
  it('turns cells into text', () => {
    expect(cellText(new Date(Date.UTC(2015, 5, 3)))).toBe('2015-06-03')
    expect(cellText(78)).toBe('78')
    expect(cellText(78.5)).toBe('78.5')
    expect(cellText(919876543210)).toBe('919876543210')
    expect(cellText(null)).toBe('')
    expect(cellText('  AB ')).toBe('AB')
  })
  it('writes CSV with quotes and skips empty rows', () => {
    expect(rowsToCsvText([['Name', 'Note'], ['Nair, Anu', 'said "hi"'], [null, ''], ['B', 5]])).toBe(
      'Name,Note\n"Nair, Anu","said ""hi"""\nB,5',
    )
  })
  it('parses CSV text', () => {
    expect(parseCsvText('a,b\r\n"x, y","q""q"\n1,')).toEqual([['a', 'b'], ['x, y', 'q"q'], ['1', '']])
  })
  it('makes an xlsx that Excel readers can open, with phones kept as text', async () => {
    const bytes = buildXlsx([['Name', 'Phone', 'Maths (50)'], ['Anu & Co <x>', '+919876543210', '45'], ['Ben', '919876543210', 'AB']])
    const sheets = await readXlsx(Buffer.from(bytes))
    expect(sheets[0].data).toEqual([['Name', 'Phone', 'Maths (50)'], ['Anu & Co <x>', '+919876543210', 45], ['Ben', '919876543210', 'AB']])
    expect(rowsToCsvText(sheets[0].data)).toBe('Name,Phone,Maths (50)\nAnu & Co <x>,+919876543210,45\nBen,919876543210,AB')
  })
  it('refuses old .xls files with a clear message', async () => {
    await expect(fileToCsv(new File(['x'], 'marks.xls'))).rejects.toBeInstanceOf(SheetError)
    expect(await fileToCsv(new File(['a,b'], 'marks.csv'))).toBe('a,b')
  })
})
