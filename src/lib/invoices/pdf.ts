// ============================================================
// GST invoice PDF (A4), drawn with pdf-lib.
//
// Noto Sans, trimmed to Latin and ₹ with fonttools, is embedded whole (fontkit
// subsetting drops glyphs), so ₹ and Indian names print
// correctly. Fonts live next to this file and are read at run time;
// next.config.ts makes sure they are deployed with the API routes.
// ============================================================

import { readFile } from 'node:fs/promises'
import path from 'node:path'

import fontkit from '@pdf-lib/fontkit'
import { degrees, PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'

import { amountInWords, exportDeclaration, formatAmount, stateName, type ExportType, type InvoiceTotals } from './gst'

export interface SellerSnapshot {
  legalName: string
  tradeName: string | null
  gstRegistered: boolean
  gstin: string | null
  address: string
  stateCode: string
  phone: string | null
  email: string | null
  bankDetails: string
  terms: string
  /** LUT reference for exports (migration 099); missing on older invoices. */
  lutArn?: string | null
}

export interface InvoicePdfInput {
  number: string
  date: string // YYYY-MM-DD
  docType: 'tax_invoice' | 'bill_of_supply' | 'invoice'
  seller: SellerSnapshot
  customer: { name: string; phone: string | null; gstin: string | null; address: string; country?: string | null }
  placeOfSupply: string
  /** Exports (place of supply 96): "lut" or "igst" (migration 099). */
  exportType?: ExportType | null
  totals: InvoiceTotals
  paid: { method: string | null; transactionId: string | null; paidAt: string | null } | null
  notes: string
  cancelled: boolean
  /** A quotation or proforma uses the same layout with its own title and facts. */
  kind?: 'invoice' | 'quotation' | 'proforma' | 'receipt'
  /** Proforma: the quotation it was made from. */
  reference?: string | null
  /** Receipt: the papers it settles, printed with the other facts. */
  references?: Array<[string, string]>
  /** Quotations: YYYY-MM-DD the price holds until. */
  validUntil?: string | null
  /** The business's signature (PNG or JPEG), printed above "Authorised signatory". */
  signature?: Uint8Array | null
  /** Print "INVOICE" instead of "TAX INVOICE" (Settings > Invoices). */
  plainTitle?: boolean
  /** The business's logo (PNG or JPEG), top left (migration 097). */
  logo?: Uint8Array | null
  /** '#RRGGBB' brand colour; the standard dark blue when missing. */
  brandColor?: string | null
  /** Line pictures (PNG or JPEG), keyed by the line's image path. */
  images?: Map<string, Uint8Array>
}

const FONT_DIR = path.join(process.cwd(), 'src', 'lib', 'invoices', 'fonts')
let fontCache: Promise<[Uint8Array, Uint8Array]> | null = null

export function loadFonts() {
  fontCache ??= Promise.all([
    readFile(path.join(FONT_DIR, 'NotoSans-Regular.ttf')),
    readFile(path.join(FONT_DIR, 'NotoSans-Bold.ttf')),
  ]).catch((err) => {
    fontCache = null
    throw err
  })
  return fontCache
}

const A4 = { w: 595.28, h: 841.89 }
const M = 40 // margin
const INK = rgb(0.1, 0.13, 0.16)
const MUTED = rgb(0.38, 0.42, 0.45)
const LINE = rgb(0.82, 0.84, 0.86)
const BRAND = rgb(0.012, 0.196, 0.286) // #033249
const WHITE = rgb(1, 1, 1)

type Rgb = ReturnType<typeof rgb>

/**
 * The brand colour and what goes with it: a soft tint for shaded areas,
 * a colour for text (very light colours are too faint to read, so text
 * falls back to ink) and the text colour on a filled band.
 */
export function brandPalette(hex: string | null | undefined): { fill: Rgb; tint: Rgb; text: Rgb; onFill: Rgb } {
  const m = typeof hex === 'string' ? hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i) : null
  if (!m) return { fill: BRAND, tint: rgb(0.93, 0.95, 0.96), text: BRAND, onFill: WHITE }
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16) / 255)
  // Relative luminance (sRGB).
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  const mix = (c: number) => c + (1 - c) * 0.9
  return {
    fill: rgb(r, g, b),
    tint: rgb(mix(r), mix(g), mix(b)),
    text: lum > 0.45 ? INK : rgb(r, g, b),
    onFill: lum > 0.45 ? INK : WHITE,
  }
}

/** 09526015891 or 9526015891 -> "+91 9526015891". Anything else is shown as typed. */
export function displayPhone(raw: string): string {
  const d = raw.replace(/\D/g, '')
  const ten = /^[6-9]\d{9}$/
  if (ten.test(d)) return `+91 ${d}`
  if (d.length === 11 && d.startsWith('0') && ten.test(d.slice(1))) return `+91 ${d.slice(1)}`
  if (d.length === 12 && d.startsWith('91') && ten.test(d.slice(2))) return `+91 ${d.slice(2)}`
  return raw.trim()
}

/**
 * A red band across the top right corner with CANCELLED on it, so it
 * never sits on top of the invoice number or anything else.
 */
function cancelledRibbon(p: PDFPage, font: PDFFont) {
  const near = 32 // where the band's inner edge meets the page edges
  const far = 70 // and its outer edge (clear of the title)
  // SVG path coordinates run downwards from the page's top left corner.
  p.drawSvgPath(`M ${A4.w - far} 0 L ${A4.w - near} 0 L ${A4.w} ${near} L ${A4.w} ${far} Z`, {
    x: 0,
    y: A4.h,
    color: rgb(0.75, 0.1, 0.1),
  })
  const label = 'CANCELLED'
  const size = 8.5
  const w = font.widthOfTextAtSize(label, size)
  const mid = (near + far) / 4 // centre of the band, measured from the corner along each edge
  const cx = A4.w - mid
  const cy = A4.h - mid
  const k = Math.SQRT1_2
  // Reading direction (down and right) and the direction "up" from the text.
  const dir = { x: k, y: -k }
  const up = { x: k, y: k }
  p.drawText(label, {
    x: cx - (w / 2) * dir.x - size * 0.35 * up.x,
    y: cy - (w / 2) * dir.y - size * 0.35 * up.y,
    size,
    font,
    color: rgb(1, 1, 1),
    rotate: degrees(-45),
  })
}

// Union territories are not called "State".
const UNION_TERRITORIES = new Set(['01', '04', '07', '26', '31', '34', '35', '38', '97'])

/** "Kerala State", or just the name for a union territory such as Delhi. */
export function sellerStateLine(code: string): string {
  const name = stateName(code)
  if (!name) return ''
  return UNION_TERRITORIES.has(code) ? name : `${name} State`
}

/** PNG files start with these bytes; anything else is treated as JPEG. */
function isPng(b: Uint8Array): boolean {
  return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
}

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split('-')
  return `${d}-${m}-${y}`
}

const charSets = new WeakMap<PDFFont, Set<number>>()

/**
 * The trimmed fonts cover Latin and the rupee sign only. Emoji are dropped
 * and any other character the font lacks becomes "?", so a name typed in
 * another script never breaks the PDF.
 */
export function cleanText(s: string, font: PDFFont): string {
  let have = charSets.get(font)
  if (!have) {
    have = new Set(font.getCharacterSet())
    charSets.set(font, have)
  }
  return Array.from(s.normalize('NFC'), (ch) => {
    if (ch === '\n' || ch === '\r' || have.has(ch.codePointAt(0)!)) return ch
    if (/[\p{Extended_Pictographic}‍️\u{1F3FB}-\u{1F3FF}]/u.test(ch)) return ''
    return /\s/.test(ch) ? ' ' : '?'
  })
    .join('')
    .replace(/ {2,}/g, ' ')
}

/** Splits text into lines that fit `width`, keeping the author's line breaks. */
export function wrap(raw: string, font: PDFFont, size: number, width: number): string[] {
  const text = cleanText(raw, font)
  const out: string[] = []
  for (const para of text.split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      out.push('')
      continue
    }
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next
        continue
      }
      if (line) out.push(line)
      // A single word wider than the column is cut.
      let w = word
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let cut = w.length - 1
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--
        out.push(w.slice(0, cut))
        w = w.slice(cut)
      }
      line = w
    }
    if (line) out.push(line)
  }
  return out
}

export async function renderInvoicePdf(inv: InvoicePdfInput): Promise<Uint8Array> {
  const [regularBytes, boldBytes] = await loadFonts()
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(regularBytes, { subset: false })
  const bold = await doc.embedFont(boldBytes, { subset: false })
  const docName =
    inv.kind === 'quotation' ? 'Quotation' : inv.kind === 'proforma' ? 'Proforma invoice' : inv.kind === 'receipt' ? 'Payment receipt' : 'Invoice'
  doc.setTitle(`${docName} ${inv.number}`)
  doc.setAuthor(cleanText(inv.seller.legalName, font))
  doc.setCreator('Chatzi')

  let page: PDFPage = doc.addPage([A4.w, A4.h])
  let y = A4.h - M

  const text = (s: string, x: number, yy: number, size = 9, f: PDFFont = font, color = INK) =>
    page.drawText(cleanText(s, f), { x, y: yy, size, font: f, color })
  const right = (s: string, xRight: number, yy: number, size = 9, f: PDFFont = font, color = INK) =>
    text(s, xRight - f.widthOfTextAtSize(cleanText(s, f), size), yy, size, f, color)
  const hline = (yy: number, x1 = M, x2 = A4.w - M, color = LINE) =>
    page.drawLine({ start: { x: x1, y: yy }, end: { x: x2, y: yy }, thickness: 0.6, color })

  const newPage = () => {
    page = doc.addPage([A4.w, A4.h])
    y = A4.h - M
  }

  // ---------- Title band ----------
  const quote = inv.kind === 'quotation'
  const proforma = inv.kind === 'proforma'
  const receipt = inv.kind === 'receipt'
  const title = quote ? 'QUOTATION' : proforma ? 'PROFORMA INVOICE' : receipt ? 'PAYMENT RECEIPT' : inv.docType === 'bill_of_supply' ? 'BILL OF SUPPLY' : inv.docType === 'invoice' || inv.plainTitle ? 'INVOICE' : 'TAX INVOICE'
  const pal = brandPalette(inv.brandColor)
  page.drawRectangle({ x: 0, y: A4.h - 8, width: A4.w, height: 8, color: pal.fill })
  if (inv.logo) {
    try {
      const img = isPng(inv.logo) ? await doc.embedPng(inv.logo) : await doc.embedJpg(inv.logo)
      // Fit inside 150 x 56 points, top left.
      const scale = Math.min(150 / img.width, 56 / img.height, 1)
      const w = img.width * scale
      const h = img.height * scale
      page.drawImage(img, { x: M, y: y - h + 4, width: w, height: h })
      y -= h + 8
    } catch (err) {
      console.warn('[invoices] logo image skipped:', err instanceof Error ? err.message : err)
    }
  }
  const sellerName = inv.seller.tradeName || inv.seller.legalName
  for (const l of wrap(sellerName, bold, 16, 330)) {
    text(l, M, y - 10, 16, bold, pal.text)
    y -= 20
  }
  right(title, A4.w - M, A4.h - M - 10, 16, bold, pal.text)

  // Seller details
  y -= 2
  const sellerLines = [
    ...(inv.seller.tradeName && inv.seller.tradeName !== inv.seller.legalName ? [inv.seller.legalName] : []),
    ...wrap(inv.seller.address, font, 9, 330),
    sellerStateLine(inv.seller.stateCode),
    ...(inv.seller.gstRegistered && inv.seller.gstin ? [`GSTIN: ${inv.seller.gstin}`] : []),
    ...(inv.seller.phone ? [`Tel: ${displayPhone(inv.seller.phone)}`] : []),
    ...(inv.seller.email ? [`E-mail: ${inv.seller.email}`] : []),
  ].filter((l) => l !== '')
  for (const l of sellerLines) {
    text(l, M, y - 9, 9, l.startsWith('GSTIN') ? bold : font, l.startsWith('GSTIN') ? INK : MUTED)
    y -= 12
  }

  // Invoice facts (right column)
  const facts: Array<[string, string]> = [
    [quote ? 'Quotation No.' : proforma ? 'Proforma No.' : receipt ? 'Receipt No.' : 'Invoice No.', inv.number],
    ['Date', fmtDate(inv.date)],
    ...((quote || proforma) && inv.validUntil ? ([['Valid until', fmtDate(inv.validUntil)]] as Array<[string, string]>) : []),
    ...(proforma && inv.reference ? ([['Quotation ref.', inv.reference]] as Array<[string, string]>) : []),
    ...(receipt ? (inv.references ?? []) : []),
    ['Place of supply', `${stateName(inv.placeOfSupply)} (${inv.placeOfSupply})`],
  ]
  let fy = A4.h - M - 34
  for (const [k, v] of facts) {
    right(k, A4.w - M - 120, fy, 9, font, MUTED)
    right(v, A4.w - M, fy, 9, bold)
    fy -= 13
  }
  y = Math.min(y, fy) - 10
  hline(y)

  // ---------- Bill to ----------
  y -= 16
  text(receipt ? 'RECEIVED FROM' : 'BILL TO', M, y, 8, bold, pal.text)
  y -= 14
  text(inv.customer.name || 'Customer', M, y, 11, bold)
  y -= 13
  const custLines = [
    ...(inv.customer.address ? wrap(inv.customer.address, font, 9, 300) : []),
    ...(inv.customer.country ? [`Country: ${inv.customer.country}`] : []),
    ...(inv.customer.phone ? [`Phone: ${inv.customer.phone}`] : []),
    ...(inv.customer.gstin ? [`GSTIN: ${inv.customer.gstin}`] : []),
  ]
  for (const l of custLines) {
    text(l, M, y, 9, font, MUTED)
    y -= 12
  }
  // Exports: the declaration GST law asks for, right under the customer.
  const declaration = exportDeclaration(inv.exportType, inv.seller.lutArn)
  if (declaration) {
    y -= 4
    for (const l of wrap(declaration, bold, 9, A4.w - 2 * M)) {
      text(l, M, y, 9, bold, pal.text)
      y -= 12
    }
  }
  y -= 8

  // ---------- Items table ----------
  const tax = inv.docType === 'tax_invoice'
  const inter = inv.totals.igst > 0 || inv.placeOfSupply !== inv.seller.stateCode
  // A discount column only when something is discounted; it needs the room.
  const disc = inv.totals.lines.some((l) => l.discount)
  // Column right edges (x) and labels.
  const cols = (tax
    ? [
        { key: 'n', label: '#', x: M + 16, align: 'left' as const, left: M + 4 },
        { key: 'desc', label: 'Description', x: 0, align: 'left' as const, left: M + 22 },
        { key: 'hsn', label: 'HSN/SAC', x: 0, align: 'left' as const, left: disc ? 226 : 250 },
        { key: 'qty', label: 'Qty', x: disc ? 302 : 330, align: 'right' as const },
        { key: 'rate', label: 'Rate', x: disc ? 362 : 390, align: 'right' as const },
        { key: 'disc', label: 'Disc.', x: 396, align: 'right' as const },
        { key: 'taxable', label: 'Taxable', x: disc ? 456 : 450, align: 'right' as const },
        { key: 'gst', label: 'GST', x: 490, align: 'right' as const },
        { key: 'total', label: 'Amount', x: A4.w - M - 4, align: 'right' as const },
      ]
    : [
        { key: 'n', label: '#', x: M + 16, align: 'left' as const, left: M + 4 },
        { key: 'desc', label: 'Description', x: 0, align: 'left' as const, left: M + 22 },
        { key: 'hsn', label: 'HSN/SAC', x: 0, align: 'left' as const, left: disc ? 278 : 300 },
        { key: 'qty', label: 'Qty', x: disc ? 362 : 400, align: 'right' as const },
        { key: 'rate', label: 'Rate', x: disc ? 432 : 470, align: 'right' as const },
        { key: 'disc', label: 'Disc.', x: 474, align: 'right' as const },
        { key: 'total', label: 'Amount', x: A4.w - M - 4, align: 'right' as const },
      ]
  ).filter((c) => disc || c.key !== 'disc')
  const descWidth = (cols.find((c) => c.key === 'hsn')!.left ?? 250) - (M + 22) - 8

  const header = () => {
    page.drawRectangle({ x: M, y: y - 7, width: A4.w - 2 * M, height: 22, color: pal.fill })
    for (const c of cols) {
      if (c.align === 'right') right(c.label, c.x, y, 8, bold, pal.onFill)
      else text(c.label, c.left!, y, 8, bold, pal.onFill)
    }
    y -= 22
  }
  header()

  const PIC = 40 // the square a line picture fits in
  const embedded = new Map<string, PDFImage | null>()
  for (const l of inv.totals.lines) {
    const bytes = l.image ? inv.images?.get(l.image) : undefined
    if (!l.image || !bytes || embedded.has(l.image)) continue
    try {
      embedded.set(l.image, isPng(bytes) ? await doc.embedPng(bytes) : await doc.embedJpg(bytes))
    } catch (err) {
      console.warn('[invoices] line picture skipped:', err instanceof Error ? err.message : err)
      embedded.set(l.image, null)
    }
  }

  inv.totals.lines.forEach((l, i) => {
    const pic = l.image ? embedded.get(l.image) : null
    const textLeft = M + 22 + (pic ? PIC + 8 : 0)
    const textWidth = descWidth - (pic ? PIC + 8 : 0)
    // The name, then the longer description in smaller grey text.
    const rows = [
      ...wrap(l.name, font, 9, textWidth).map((s) => ({ s, size: 9, color: INK, gap: 12 })),
      ...(l.description ? wrap(l.description, font, 8, textWidth) : []).map((s) => ({ s, size: 8, color: MUTED, gap: 10 })),
    ]
    const sectionLines = l.section ? wrap(l.section, bold, 9, A4.w - 2 * M - 12) : []
    const sectionH = sectionLines.length ? sectionLines.length * 12 + 8 : 0
    const h = Math.max(rows.reduce((s, r) => s + r.gap, 0), pic ? PIC : 0, l.unit ? 22 : 12) + 6
    // Keep a line whole when it fits on a page; a very long one runs on.
    if (y - sectionH - Math.min(h, 420) < (i === inv.totals.lines.length - 1 ? 200 : 90)) {
      newPage()
      header()
    }
    if (sectionH) {
      page.drawRectangle({ x: M, y: y - sectionH + 13, width: A4.w - 2 * M, height: sectionH - 2, color: pal.tint })
      sectionLines.forEach((s, j) => text(s, M + 6, y - j * 12, 9, bold, pal.text))
      y -= sectionH + 3
    }
    const values: Record<string, string> = {
      n: String(i + 1),
      hsn: l.hsnSac ?? '',
      qty: String(l.quantity),
      disc: l.discount ? `${l.discount}%` : '',
      // Without a tax table the price shown is what one costs before discount.
      rate: formatAmount(tax ? l.unitTaxable : l.discount ? (l.unitPrice ?? l.total / l.quantity) : l.total / l.quantity),
      taxable: formatAmount(l.taxable),
      gst: `${l.gstRate}%`,
      total: formatAmount(l.total),
    }
    for (const c of cols) {
      if (c.key === 'desc') continue
      if (c.align === 'right') right(values[c.key], c.x, y, 9)
      else text(values[c.key], c.left!, y, 9)
    }
    if (l.unit) right(l.unit.slice(0, 10), cols.find((c) => c.key === 'qty')!.x, y - 10, 7.5, font, MUTED)
    if (pic) {
      const scale = Math.min(PIC / pic.width, PIC / pic.height)
      const w = pic.width * scale
      const ph = pic.height * scale
      page.drawImage(pic, { x: M + 22 + (PIC - w) / 2, y: y + 8 - ph, width: w, height: ph })
    }
    const top = y
    let ry = y
    let ran = false
    for (const r of rows) {
      if (ry < 60) {
        newPage()
        header()
        ry = y
        ran = true
      }
      if (r.s) text(r.s, textLeft, ry, r.size, font, r.color)
      ry -= r.gap
    }
    y = ran ? ry - 6 : top - h
    hline(y + 8)
  })

  // ---------- Totals ----------
  if (y < 230) newPage()
  y -= 8
  const totalsX = A4.w - M - 4
  const labelX = 380
  const row = (label: string, value: string, strong = false) => {
    if (strong) page.drawRectangle({ x: labelX - 8, y: y - 7, width: A4.w - M - labelX + 8, height: 22, color: pal.tint })
    text(label, labelX, y, strong ? 10 : 9, strong ? bold : font, strong ? pal.text : MUTED)
    right(value, totalsX, y, strong ? 11 : 9, strong ? bold : font)
    y -= strong ? 18 : 14
  }
  if (tax) {
    row('Taxable value', formatAmount(inv.totals.taxable))
    if (inter) {
      row('IGST', formatAmount(inv.totals.igst))
    } else {
      row('CGST', formatAmount(inv.totals.cgst))
      row('SGST', formatAmount(inv.totals.sgst))
    }
  }
  hline(y + 9, labelX, A4.w - M)
  y -= 4
  row('Total (₹)', `₹${formatAmount(inv.totals.total)}`, true)

  // Amount in words, left of the totals.
  let wy = y + 12
  for (const l of wrap(amountInWords(inv.totals.total), bold, 9, A4.w - 2 * M)) {
    text(l, M, wy - 18, 9, bold)
    wy -= 12
  }
  y = Math.min(y, wy - 18) - 12

  if (quote) {
    // A quotation asks for nothing yet.
  } else if (proforma) {
    text(`Amount payable: ₹${formatAmount(inv.totals.total)}`, M, y, 10, bold, pal.text)
    y -= 14
    text('This is a proforma invoice, not a tax invoice. The tax invoice is issued separately.', M, y, 8.5, font, MUTED)
    y -= 20
  } else if (receipt) {
    text(`Received with thanks: ₹${formatAmount(inv.totals.total)}`, M, y, 11, bold, pal.text)
    y -= 15
    const how = [
      inv.paid?.paidAt ? `Paid on ${fmtDate(inv.paid.paidAt.slice(0, 10))}` : '',
      inv.paid?.method && inv.paid.method !== 'manual' ? `Mode: ${inv.paid.method.replace(/_/g, ' ').toUpperCase()}` : '',
      inv.paid?.transactionId ? `Transaction ref: ${inv.paid.transactionId}` : '',
    ].filter(Boolean)
    for (const l of how) {
      text(l, M, y, 9, font, INK)
      y -= 12
    }
    y -= 10
  } else if (inv.paid && !inv.cancelled) {
    const via = [inv.paid.method ? `via ${inv.paid.method.toUpperCase()}` : '', inv.paid.transactionId ? `ref ${inv.paid.transactionId}` : '']
      .filter(Boolean)
      .join(', ')
    const when = inv.paid.paidAt ? ` on ${fmtDate(inv.paid.paidAt.slice(0, 10))}` : ''
    page.drawRectangle({ x: M, y: y - 5, width: 220, height: 18, color: rgb(0.9, 0.97, 0.93) })
    text(`PAID${when}${via ? ` (${via})` : ''}`.slice(0, 60), M + 6, y, 9, bold, rgb(0.1, 0.45, 0.25))
    y -= 26
  } else if (!inv.cancelled) {
    text('Payment due', M, y, 9, bold, rgb(0.7, 0.4, 0.05))
    y -= 20
  }

  const block = (label: string, body: string) => {
    if (!body.trim()) return
    const lines = wrap(body, font, 8.5, A4.w - 2 * M)
    if (y - lines.length * 11 - 16 < 70) newPage()
    text(label, M, y, 8, bold, pal.text)
    y -= 12
    for (const l of lines) {
      text(l, M, y, 8.5, font, INK)
      y -= 11
    }
    y -= 8
  }
  block('NOTES', inv.notes)
  // Nothing is left to pay or agree on a receipt.
  if (!receipt) {
    block('BANK DETAILS', inv.seller.bankDetails)
    block('TERMS', inv.seller.terms)
  }
  if (!tax) block('', 'Composition taxable person or unregistered supplier, not eligible to collect tax on supplies.')

  // ---------- Signature and footer (last page) ----------
  const SIG_GAP = 64
  if (y - 10 - SIG_GAP < 44) newPage()
  const sigY = Math.min(y - 10, 120)
  right(`For ${inv.seller.legalName}`, A4.w - M, sigY, 9, bold)
  if (inv.signature) {
    try {
      const img = isPng(inv.signature) ? await doc.embedPng(inv.signature) : await doc.embedJpg(inv.signature)
      // Fit inside 150 x 44 points, right aligned, between the two lines.
      const scale = Math.min(150 / img.width, 44 / img.height, 1)
      const w = img.width * scale
      const h = img.height * scale
      page.drawImage(img, { x: A4.w - M - w, y: sigY - 6 - h, width: w, height: h })
    } catch (err) {
      console.warn('[invoices] signature image skipped:', err instanceof Error ? err.message : err)
    }
  }
  right('Authorised signatory', A4.w - M, sigY - SIG_GAP, 8, font, MUTED)

  const pages = doc.getPages()
  pages.forEach((p, i) => {
    if (inv.cancelled) cancelledRibbon(p, bold)
    p.drawRectangle({ x: 0, y: 0, width: A4.w, height: 4, color: pal.fill })
    const footer = `This is a computer generated ${quote ? 'quotation' : proforma ? 'proforma invoice' : receipt ? 'receipt' : tax ? 'invoice' : 'bill'}.  ·  Page ${i + 1} of ${pages.length}`
    p.drawText(footer, {
      x: (A4.w - font.widthOfTextAtSize(footer, 7.5)) / 2,
      y: 24,
      size: 7.5,
      font,
      color: MUTED,
    })
  })

  return doc.save()
}
