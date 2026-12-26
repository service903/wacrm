// The template that sends a quotation to a chat that has been quiet for
// more than 24 hours, for signing. Settings > Deals > Agreements and e-sign
// sends it to Meta. Safe in the browser.
// Variables: 1 customer name, 2 business name, 3 quotation number,
// 4 service, 5 amount, 6 valid until.

export const QUOTE_TEMPLATE_NAME = 'quotation_review_sign'

export const QUOTE_TEMPLATE_BODY =
  'Dear {{1}},\n\n{{2}} has prepared quotation {{3}} for {{4}}.\n\nAmount: {{5}}\nValid until: {{6}}\n\nPlease tap the button below to read it and sign with your finger. Reply here if you have any questions.'

export const QUOTE_TEMPLATE_SAMPLES = ['Anu', 'Legalright', 'QT/26-27/0001', 'GST registration', 'Rs. 4,999', '30 Dec 2026']

export function quoteTemplatePayload(signBase: string, buttonText: string) {
  return {
    name: QUOTE_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: QUOTE_TEMPLATE_BODY,
    sample_values: { body: QUOTE_TEMPLATE_SAMPLES },
    buttons: [
      {
        type: 'URL' as const,
        text: buttonText,
        url: `${signBase}{{1}}`,
        example: `${signBase}x7Kq2mVb9TzR4LwPa1NcYe`,
      },
    ],
  }
}
