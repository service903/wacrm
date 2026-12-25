// ============================================================
// GST invoice maths (migration 070). Pure, so it is easy to test.
//
// Money is whole paise (Rs 1 = 100). Prices on payments already include
// GST, so each line is split back into taxable value and tax:
//   same state as the seller  -> CGST + SGST (half each)
//   another state             -> IGST
// A seller that is not GST registered issues a Bill of Supply: no tax.
// ============================================================

/** GST state and union territory codes. */
export const GST_STATES: ReadonlyArray<{ code: string; name: string }> = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
  { code: '97', name: 'Other Territory' },
]

/** Place of supply for a customer outside India (GST code for other countries). */
export const EXPORT_POS = '96'
export const EXPORT_POS_NAME = 'Outside India'

/** States plus "Outside India", for the place of supply on invoices and quotations. */
export const PLACES_OF_SUPPLY: ReadonlyArray<{ code: string; name: string }> = [
  ...GST_STATES,
  { code: EXPORT_POS, name: EXPORT_POS_NAME },
]

export function stateName(code: string | null | undefined): string {
  if (code === EXPORT_POS) return EXPORT_POS_NAME
  return GST_STATES.find((s) => s.code === code)?.name ?? ''
}

export function isStateCode(v: unknown): v is string {
  return typeof v === 'string' && GST_STATES.some((s) => s.code === v)
}

/** A state, or "96" for a customer outside India. */
export function isPlaceOfSupply(v: unknown): v is string {
  return v === EXPORT_POS || isStateCode(v)
}

/**
 * How an export is taxed. "lut": zero rated under a Letter of Undertaking,
 * no IGST. "igst": IGST charged (the business claims it back). Only for a
 * GST registered seller and a customer outside India; otherwise null.
 */
export type ExportType = 'lut' | 'igst'

export function exportTypeFor(placeOfSupply: string, gstRegistered: boolean, requested: unknown): ExportType | null {
  if (placeOfSupply !== EXPORT_POS || !gstRegistered) return null
  return requested === 'igst' ? 'igst' : 'lut'
}

/** The line GST law asks for on an export invoice. */
export function exportDeclaration(type: ExportType | null | undefined, lutArn?: string | null): string {
  if (type === 'lut') {
    const ref = lutArn?.trim() ? ` (LUT ${lutArn.trim()})` : ''
    return `Supply meant for export under Letter of Undertaking${ref} without payment of IGST.`
  }
  if (type === 'igst') return 'Supply meant for export on payment of IGST.'
  return ''
}

/** 15 characters: 2 digit state code, PAN, entity number, Z, check. */
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** Format and checksum check, as the GST portal does. */
export function isValidGstin(raw: string): boolean {
  const g = raw.trim().toUpperCase()
  if (!GSTIN_RE.test(g) || !isStateCode(g.slice(0, 2))) return false
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(v / 36) + (v % 36)
  }
  const check = GSTIN_CHARS[(36 - (sum % 36)) % 36]
  return g[14] === check
}

// ------------------------------------------------------------
// Dates and numbers
// ------------------------------------------------------------

/** The date in India (IST) as YYYY-MM-DD. */
export function indiaDate(at: Date = new Date()): string {
  const ist = new Date(at.getTime() + 5.5 * 60 * 60 * 1000)
  return ist.toISOString().slice(0, 10)
}

/** Financial year for a YYYY-MM-DD date: 2026-12-05 -> "26-27". */
export function financialYear(isoDate: string): string {
  const [y, m] = isoDate.split('-').map(Number)
  const start = m >= 4 ? y : y - 1
  const two = (n: number) => String(n % 100).padStart(2, '0')
  return `${two(start)}-${two(start + 1)}`
}

/** INV/26-27/0001. GST allows at most 16 characters. */
export function invoiceNumber(prefix: string, fy: string, seq: number): string {
  return `${prefix}/${fy}/${String(seq).padStart(4, '0')}`
}

export const INVOICE_NUMBER_MAX = 16

// ------------------------------------------------------------
// Lines and totals
// ------------------------------------------------------------

/** Extra things a line can carry. All optional, so older documents still read. */
export interface LineDetails {
  /** A longer text printed under the item name. */
  description?: string
  /** "box", "hour" and so on. */
  unit?: string
  /** Percent off this line, 0 to 99.99. */
  discount?: number
  /** True when unitPrice is before GST, so GST is added on top. */
  taxExtra?: boolean
  /** Storage path of the picture, in this account's chat-media folder. */
  image?: string
  /** A heading printed above this line. */
  section?: string
}

export interface InvoiceLineInput extends LineDetails {
  name: string
  hsnSac?: string | null
  quantity: number
  /** Price of one in paise, GST included unless taxExtra. */
  unitPrice: number
  /** Percent. Ignored on a Bill of Supply. */
  gstRate: number
}

export interface InvoiceLine extends LineDetails {
  /** Price of one as it was typed, kept so the line can be edited or copied. */
  unitPrice?: number
  name: string
  hsnSac: string | null
  quantity: number
  /** Value before GST of one unit, paise (rounded). */
  unitTaxable: number
  gstRate: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
  /** What the customer paid for this line, paise. */
  total: number
}

export interface InvoiceTotals {
  lines: InvoiceLine[]
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
}

const DETAIL_KEYS = ['description', 'unit', 'discount', 'taxExtra', 'image', 'section'] as const

/** Only the details that are filled in. */
export function lineDetails(l: LineDetails): LineDetails {
  return Object.fromEntries(DETAIL_KEYS.filter((k) => l[k]).map((k) => [k, l[k]]))
}

/** A stored line as it was typed, to edit it or to copy it to another document. */
export function lineAsInput(
  l: LineDetails & Pick<InvoiceLine, 'name' | 'hsnSac' | 'quantity' | 'gstRate' | 'total' | 'unitPrice'>,
): InvoiceLineInput {
  return {
    name: l.name,
    hsnSac: l.hsnSac,
    quantity: l.quantity,
    unitPrice: l.unitPrice ?? Math.round(l.total / Math.max(1, l.quantity)),
    gstRate: l.gstRate,
    ...lineDetails(l),
  }
}

/**
 * Splits lines into taxable value and tax. With GST inclusive prices the
 * line total is what the customer pays and tax is the remainder, so the
 * paise always add up. With taxExtra the GST is added to the price.
 * A discount comes off the price before either.
 */
export function computeInvoice(
  inputs: InvoiceLineInput[],
  opts: { sellerState: string; placeOfSupply: string; billOfSupply: boolean; zeroRated?: boolean },
): InvoiceTotals {
  const interState = opts.sellerState !== opts.placeOfSupply
  const lines = inputs.map((it): InvoiceLine => {
    const gross = it.unitPrice * it.quantity
    const net = gross - Math.round((gross * (it.discount ?? 0)) / 100)
    // An export under LUT carries no GST: the price is the full amount.
    const rate = opts.billOfSupply || opts.zeroRated ? 0 : it.gstRate
    const beforeTax = (amount: number) => (rate && !it.taxExtra ? Math.round((amount * 100) / (100 + rate)) : amount)
    const taxable = beforeTax(net)
    const tax = it.taxExtra ? Math.round((taxable * rate) / 100) : net - taxable
    const total = taxable + tax
    const cgst = interState ? 0 : Math.round(tax / 2)
    const sgst = interState ? 0 : tax - cgst
    return {
      name: it.name,
      hsnSac: it.hsnSac ?? null,
      quantity: it.quantity,
      // Before any discount, so Rate x Qty less Discount gives the taxable value.
      unitTaxable: Math.round(beforeTax(gross) / it.quantity),
      unitPrice: it.unitPrice,
      ...lineDetails(it),
      gstRate: rate,
      taxable,
      cgst,
      sgst,
      igst: interState ? tax : 0,
      total,
    }
  })
  const sum = (k: 'taxable' | 'cgst' | 'sgst' | 'igst' | 'total') => lines.reduce((s, l) => s + l[k], 0)
  return { lines, taxable: sum('taxable'), cgst: sum('cgst'), sgst: sum('sgst'), igst: sum('igst'), total: sum('total') }
}

/** 123456 paise -> "1,234.56" (Indian grouping, always 2 decimals). */
export function formatAmount(paise: number): string {
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100)
}

// ------------------------------------------------------------
// Amount in words (Indian system: thousand, lakh, crore)
// ------------------------------------------------------------

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen',
]
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']

function belowHundred(n: number): string {
  if (n < 20) return ONES[n]
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`
}

function belowThousand(n: number): string {
  const h = Math.floor(n / 100)
  const rest = n % 100
  return [h ? `${ONES[h]} Hundred` : '', rest ? belowHundred(rest) : ''].filter(Boolean).join(' ')
}

export function numberToIndianWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return ''
  n = Math.floor(n)
  if (n === 0) return 'Zero'
  const crore = Math.floor(n / 1_00_00_000)
  const lakh = Math.floor((n % 1_00_00_000) / 1_00_000)
  const thousand = Math.floor((n % 1_00_000) / 1000)
  const rest = n % 1000
  return [
    crore ? `${numberToIndianWords(crore)} Crore` : '',
    lakh ? `${belowHundred(lakh)} Lakh` : '',
    thousand ? `${belowHundred(thousand)} Thousand` : '',
    rest ? belowThousand(rest) : '',
  ]
    .filter(Boolean)
    .join(' ')
}

/** 250050 -> "Rupees Two Thousand Five Hundred and Fifty Paise Only". */
export function amountInWords(paise: number): string {
  const rupees = Math.floor(paise / 100)
  const p = paise % 100
  const parts = [`Rupees ${numberToIndianWords(rupees)}`]
  if (p) parts.push(`and ${belowHundred(p)} Paise`)
  return `${parts.join(' ')} Only`
}
