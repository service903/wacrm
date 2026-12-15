// Checks the invoice settings form (Settings > Invoices).

import { isStateCode, isValidGstin } from '@/lib/invoices/gst'
import { EMAIL_DOC_KINDS } from '@/lib/documents/email-text'
import { QUOTE_TERMS_MAX } from '@/lib/quotations/terms'

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const opt = (v: unknown, max: number) => str(v, max) || null

/** Checks the form and returns the row to save, or an error message. */
export function parseSettings(body: Record<string, unknown>): { row: Record<string, unknown> } | { error: string } {
  const legalName = str(body.legalName, 120)
  if (!legalName) return { error: 'Enter your business name as registered.' }
  const stateCode = str(body.stateCode, 2)
  if (!isStateCode(stateCode)) return { error: 'Choose your state.' }
  const gstRegistered = body.gstRegistered !== false
  const gstin = str(body.gstin, 15).toUpperCase()
  // GSTIN may be left empty for now; if typed, it must be right.
  if (gstRegistered && gstin) {
    if (!isValidGstin(gstin)) return { error: 'Enter a valid 15 character GSTIN.' }
    if (gstin.slice(0, 2) !== stateCode) return { error: 'The GSTIN does not belong to the state you chose.' }
  }
  const prefix = str(body.prefix, 4).toUpperCase() || 'INV'
  if (!/^[A-Z0-9]{1,4}$/.test(prefix)) return { error: 'The invoice prefix can have up to 4 letters or numbers.' }
  const quotePrefix = str(body.quotePrefix, 4).toUpperCase() || 'QT'
  if (!/^[A-Z0-9]{1,4}$/.test(quotePrefix)) return { error: 'The quotation prefix can have up to 4 letters or numbers.' }
  if (quotePrefix === prefix) return { error: 'Use a different prefix for quotations and invoices.' }
  const validDays = Number(body.quoteValidDays ?? 15)
  if (!Number.isInteger(validDays) || validDays < 1 || validDays > 365) {
    return { error: 'Quotations can be valid for 1 to 365 days.' }
  }
  const rate = Number(body.defaultGstRate ?? 0)
  if (!Number.isFinite(rate) || rate < 0 || rate > 40) return { error: 'The GST rate must be between 0 and 40.' }
  const hsn = str(body.defaultHsnSac, 8)
  if (hsn && !/^[0-9]{4,8}$/.test(hsn)) return { error: 'HSN/SAC is 4 to 8 digits.' }
  const lutArn = str(body.lutArn, 30).toUpperCase()
  if (lutArn && !/^[A-Z0-9/-]{6,30}$/.test(lutArn)) return { error: 'The LUT reference can have letters, numbers, / and - only.' }
  return {
    row: {
      legal_name: legalName,
      trade_name: opt(body.tradeName, 120),
      gst_registered: gstRegistered,
      gstin: gstRegistered && gstin ? gstin : null,
      address: str(body.address, 400),
      state_code: stateCode,
      phone: opt(body.phone, 30),
      email: opt(body.email, 120),
      prefix,
      bank_details: str(body.bankDetails, 400),
      terms: str(body.terms, 600),
      quote_terms: str(body.quoteTerms, QUOTE_TERMS_MAX),
      email_docs: Array.isArray(body.emailDocs)
        ? EMAIL_DOC_KINDS.filter((k) => (body.emailDocs as unknown[]).includes(k))
        : [...EMAIL_DOC_KINDS],
      default_gst_rate: Math.round(rate * 100) / 100,
      default_hsn_sac: hsn || null,
      auto_send: body.autoSend !== false,
      quote_prefix: quotePrefix,
      quote_valid_days: validDays,
      untaxed_title: body.untaxedTitle === 'bill_of_supply' ? 'bill_of_supply' : 'invoice',
      gst_title: body.gstTitle === 'invoice' ? 'invoice' : 'tax_invoice',
      lut_arn: gstRegistered && lutArn ? lutArn : null,
      brand_color: typeof body.brandColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(body.brandColor) ? body.brandColor.toLowerCase() : null,
    },
  }
}
