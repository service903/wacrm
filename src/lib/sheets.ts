// Spreadsheet files in the browser: every upload that takes a CSV also takes
// an Excel workbook (.xlsx). The first sheet is turned into CSV text, so the
// existing CSV checks work unchanged. Sample files are made as .xlsx.

import { strToU8, zipSync } from 'fflate'

export const SHEET_ACCEPT = '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export class SheetError extends Error {
  constructor(public code: 'unreadable' | 'oldXls', message: string) {
    super(message)
  }
}

const isXlsx = (f: File) => /\.xlsx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const isOldExcel = (f: File) => /\.xls$/i.test(f.name) || f.type === 'application/vnd.ms-excel'

/** One cell as text: dates as YYYY-MM-DD, whole numbers without decimals. */
export function cellText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return String(v).trim()
}

const quote = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)

/** Rows to CSV text, dropping empty rows. */
export function rowsToCsvText(rows: readonly (readonly unknown[])[]): string {
  return rows
    .map((r) => r.map(cellText))
    .filter((r) => r.some((c) => c !== ''))
    .map((r) => r.map(quote).join(','))
    .join('\n')
}

/** Reads a chosen file as CSV text: CSV as it is, or the first sheet of an Excel file. */
export async function fileToCsv(file: File): Promise<string> {
  if (isXlsx(file)) {
    const { readSheet } = await import('read-excel-file/browser')
    try {
      return rowsToCsvText(await readSheet(file))
    } catch {
      throw new SheetError('unreadable', 'This Excel file could not be read. Open it in Excel and save it again as .xlsx, or as CSV.')
    }
  }
  if (isOldExcel(file)) {
    throw new SheetError('oldXls', 'Old .xls files cannot be read. In Excel choose File > Save As > Excel Workbook (.xlsx), then upload that.')
  }
  return file.text()
}

/** Splits simple CSV text (quotes allowed) into rows. */
export function parseCsvText(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')

function colName(i: number): string {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

/**
 * A one sheet .xlsx workbook. The first row is bold. Short whole numbers
 * (marks, roll numbers) are numbers; everything else, phone numbers
 * included, is text so Excel never turns it into 9.19E+11.
 */
export function buildXlsx(rows: readonly (readonly string[])[], sheetName = 'Sheet1'): Uint8Array {
  const width = Math.max(1, ...rows.map((r) => r.length))
  const cols = Array.from({ length: width }, (_, c) => {
    const w = Math.min(40, Math.max(10, ...rows.map((r) => (r[c] ?? '').length + 2)))
    return `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`
  }).join('')
  const data = rows
    .map((r, ri) => {
      const cells = r
        .map((v, ci) => {
          const ref = `${colName(ci)}${ri + 1}`
          const s = ri === 0 ? ' s="1"' : ''
          if (ri > 0 && /^\d{1,6}(\.\d+)?$/.test(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`
          return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
        })
        .join('')
      return `<row r="${ri + 1}">${cells}</row>`
    })
    .join('')
  const name = esc(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1')
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    ),
    'xl/workbook.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
    ),
    'xl/styles.xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${data}</sheetData></worksheet>`,
    ),
  }
  return zipSync(files)
}

/** Downloads CSV sample text as an Excel file. */
export function downloadCsvAsXlsx(csv: string, filename: string, sheetName?: string) {
  const bytes = buildXlsx(parseCsvText(csv.trim()), sheetName)
  const url = URL.createObjectURL(
    new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = filename.replace(/\.csv$/i, '') + '.xlsx'
  a.click()
  URL.revokeObjectURL(url)
}
