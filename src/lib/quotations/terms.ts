// Standard terms for a quotation, offered in Settings > Invoices as a starting
// point. Written for Indian businesses; each one edits them to fit.

export const QUOTE_TERMS_MAX = 900

export function suggestedQuoteTerms(validDays: number): string {
  const days = Number.isInteger(validDays) && validDays > 0 ? validDays : 15
  return [
    `1. This quotation is valid for ${days} days from the date above. Prices may be revised after that.`,
    '2. Prices are in Indian Rupees. GST is charged as shown, at the rates in force on the invoice date.',
    '3. Payment: 50% advance to confirm the order, balance on delivery or completion.',
    '4. Delivery or start date will be confirmed when the order and advance are received.',
    '5. Anything not listed above is not included and will be quoted separately.',
    '6. Prices may change if quantities, specifications or the scope change after acceptance.',
    '7. The advance is not refundable once materials are ordered or work has started.',
    '8. Subject to the jurisdiction of the courts where our office is located.',
  ].join('\n')
}

/** Terms to print on a quotation: its own terms, or the invoice terms if none are set. */
export function quoteTermsFor(s: { terms: string; quoteTerms: string }): string {
  return s.quoteTerms.trim() || s.terms
}
