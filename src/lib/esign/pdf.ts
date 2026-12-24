// ============================================================
// E-sign PDFs (migration 089), drawn with pdf-lib and the same Noto
// Sans fonts as invoices (so ₹ and Indian names print).
//
//   renderAgreementPdf   an agreement's text as an A4 PDF
//   stampSignedPdf       the signed copy: every page gets a footer, and
//                        a certificate page is added at the end
// ============================================================

import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'

import { cleanText, loadFonts, wrap } from '@/lib/invoices/pdf'

const A4 = { w: 595.28, h: 841.89 }
const M = 50
const INK = rgb(0.1, 0.13, 0.16)
const MUTED = rgb(0.38, 0.42, 0.45)
const LINE = rgb(0.82, 0.84, 0.86)
const BRAND = rgb(0.012, 0.196, 0.286)

async function fonts(doc: PDFDocument): Promise<{ font: PDFFont; bold: PDFFont }> {
  const [regular, boldBytes] = await loadFonts()
  doc.registerFontkit(fontkit)
  return {
    font: await doc.embedFont(regular, { subset: false }),
    bold: await doc.embedFont(boldBytes, { subset: false }),
  }
}

/** "11 Dec 2026, 4:05 pm IST" */
export function istStamp(iso: string): string {
  return `${new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })} IST`
}

export async function renderAgreementPdf(input: {
  business: string
  title: string
  body: string
  date: string
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const { font, bold } = await fonts(doc)
  doc.setTitle(cleanText(input.title, font))
  doc.setAuthor(cleanText(input.business, font))
  doc.setCreator('Chatzi')

  let page: PDFPage = doc.addPage([A4.w, A4.h])
  let y = A4.h - M
  const width = A4.w - 2 * M

  if (input.business) {
    page.drawText(cleanText(input.business, bold), { x: M, y, size: 11, font: bold, color: BRAND })
    y -= 16
  }
  page.drawText(cleanText(input.date, font), { x: M, y, size: 9, font, color: MUTED })
  y -= 30
  for (const line of wrap(input.title, bold, 16, width)) {
    page.drawText(line, { x: M, y, size: 16, font: bold, color: INK })
    y -= 22
  }
  y -= 8
  page.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 0.6, color: LINE })
  y -= 22

  const size = 10.5
  const lh = 15.5
  for (const line of wrap(input.body, font, size, width)) {
    if (y < M + 40) {
      page = doc.addPage([A4.w, A4.h])
      y = A4.h - M
    }
    if (line) page.drawText(line, { x: M, y, size, font, color: INK })
    y -= line ? lh : lh * 0.7
  }
  return doc.save()
}

export interface SignatureFacts {
  requestId: string
  title: string
  business: string
  signerName: string
  signedAt: string
  ip: string | null
  device: string | null
  docHash: string
  phone: string | null
  /** Quotations: also print the signature on the last page, opposite the business's own. */
  onDocument?: boolean
}

/**
 * The signed copy: the original pages, each with a footer line, then a
 * certificate page with the signature and the facts of the signing.
 */
export async function stampSignedPdf(original: Uint8Array, signaturePng: Uint8Array, f: SignatureFacts): Promise<Uint8Array> {
  const src = await PDFDocument.load(original)
  const doc = await PDFDocument.create()
  const { font, bold } = await fonts(doc)
  doc.setTitle(cleanText(`${f.title} (signed)`, font))
  doc.setCreator('Chatzi')

  const footer = cleanText(`Signed electronically by ${f.signerName} on ${istStamp(f.signedAt)} · ID ${f.requestId}`, font)
  const pages = await doc.copyPages(src, src.getPageIndices())
  for (const p of pages) {
    doc.addPage(p)
    const { width } = p.getSize()
    p.drawText(footer, { x: 30, y: 14, size: 7, font, color: MUTED, maxWidth: width - 60 })
  }

  const img = await doc.embedPng(signaturePng)
  if (f.onDocument && pages.length) {
    // renderInvoicePdf always leaves this corner free, left of "Authorised signatory".
    const p = pages[pages.length - 1]
    const x = 40
    p.drawText('Accepted and signed by customer', { x, y: 108, size: 9, font: bold, color: INK })
    const k = Math.min(200 / img.width, 42 / img.height, 1)
    p.drawImage(img, { x, y: 62, width: img.width * k, height: img.height * k })
    p.drawText(wrap(f.signerName, bold, 9, 260)[0] ?? '', { x, y: 52, size: 9, font: bold, color: INK })
    p.drawText(istStamp(f.signedAt), { x, y: 41, size: 8, font, color: MUTED })
  }

  const cert = doc.addPage([A4.w, A4.h])
  let y = A4.h - M
  cert.drawText('Signature certificate', { x: M, y, size: 18, font: bold, color: BRAND })
  y -= 18
  cert.drawText(cleanText('This page records how and when the document above was signed.', font), { x: M, y, size: 9.5, font, color: MUTED })
  y -= 34

  const maxW = 240
  const maxH = 100
  const scale = Math.min(maxW / img.width, maxH / img.height, 1)
  const w = img.width * scale
  const h = img.height * scale
  cert.drawRectangle({ x: M, y: y - maxH - 16, width: maxW + 20, height: maxH + 16, borderColor: LINE, borderWidth: 0.8 })
  cert.drawImage(img, { x: M + 10 + (maxW - w) / 2, y: y - 8 - maxH + (maxH - h) / 2, width: w, height: h })
  y -= maxH + 32
  cert.drawText(cleanText(f.signerName, bold), { x: M, y, size: 12, font: bold, color: INK })
  y -= 30

  const rows: [string, string][] = [
    ['Document', f.title],
    ['Sent by', f.business || '-'],
    ['Signed by', f.signerName],
    ['Signed on', istStamp(f.signedAt)],
    ['WhatsApp number', f.phone || '-'],
    ['IP address', f.ip || '-'],
    ['Device', f.device || '-'],
    ['Request ID', f.requestId],
    ['Document fingerprint (SHA-256 of the PDF as sent)', f.docHash],
  ]
  for (const [k, v] of rows) {
    cert.drawText(cleanText(k, font), { x: M, y, size: 8.5, font, color: MUTED })
    y -= 13
    for (const line of wrap(v, font, 10, A4.w - 2 * M)) {
      cert.drawText(line, { x: M, y, size: 10, font, color: INK })
      y -= 14
    }
    y -= 8
  }
  y -= 6
  cert.drawLine({ start: { x: M, y }, end: { x: A4.w - M, y }, thickness: 0.6, color: LINE })
  y -= 18
  const note =
    'The signer opened a private link sent to them by the business, typed their name, drew the signature above and confirmed that they agree to the document. ' +
    'This is an electronic signature under the Information Technology Act, 2000. The fingerprint lets anyone check that the document was not changed after it was sent.'
  for (const line of wrap(note, font, 8.5, A4.w - 2 * M)) {
    cert.drawText(line, { x: M, y, size: 8.5, font, color: MUTED })
    y -= 12
  }
  return doc.save()
}
