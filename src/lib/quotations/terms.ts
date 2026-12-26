// Standard terms for a quotation, offered in Settings > Invoices as a starting
// point. Written for Indian businesses; each one edits them to fit.

export const QUOTE_TERMS_MAX = 900

export const QUOTE_TERMS_KINDS = ['general', 'services', 'products'] as const
export type QuoteTermsKind = (typeof QUOTE_TERMS_KINDS)[number]

const TERMS: Record<QuoteTermsKind, string[]> = {
  general: [
    'Prices are in Indian Rupees. Taxes are charged as shown, at the rates in force on the invoice date.',
    'Payment is due in advance to confirm the order, unless agreed otherwise in writing.',
    'Delivery or completion dates are confirmed after we receive payment and the details needed from you.',
    'Only the items listed above are included. Anything else will be quoted separately.',
    'Prices may change if the quantity, specifications or scope change.',
    'Advance payments are not refundable once work has started or materials are ordered.',
  ],
  services: [
    'Taxes are charged as shown, at the rates in force on the invoice date.',
    'The fee is payable in advance. Work starts after payment and receipt of all required documents.',
    'Government fees, portal charges and third party costs are extra unless listed above.',
    'Please give true and complete information. Delays in documents or replies will delay the work.',
    'Approvals and timelines decided by an authority or other party cannot be guaranteed.',
    'Only the services listed above are included. Anything else will be quoted separately.',
    'Fees are not refundable once work has started.',
  ],
  products: [
    'Taxes are charged as shown, at the rates in force on the invoice date.',
    'Payment: 50% advance to confirm the order, balance before delivery.',
    'Delivery dates are confirmed after the order and advance are received, and depend on stock.',
    'Transport, loading and installation are extra unless listed above.',
    'Please check the goods on delivery and report any damage or shortage within 2 days.',
    "Warranty, where given, is as per the manufacturer's terms.",
    'Goods once sold are not returned or exchanged, except for a manufacturing defect.',
  ],
}

export function suggestedQuoteTerms(validDays: number, kind: QuoteTermsKind = 'general'): string {
  const days = Number.isInteger(validDays) && validDays > 0 ? validDays : 15
  return [
    `This quotation is valid for ${days} days from the date above. Prices may be revised after that.`,
    ...TERMS[kind],
    'Subject to the jurisdiction of the courts where our office is located.',
  ]
    .map((line, i) => `${i + 1}. ${line}`)
    .join('\n')
}

/** Terms to print on a quotation: its own terms, or the invoice terms if none are set. */
export function quoteTermsFor(s: { terms: string; quoteTerms: string }): string {
  return s.quoteTerms.trim() || s.terms
}
