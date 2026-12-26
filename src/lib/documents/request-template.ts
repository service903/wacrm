// The document request template that Settings > Deals > Document
// checklists can send to Meta for approval (migration 087). Safe in the
// browser. Variables, in order: 1 customer name, 2 deal title, 3 the
// documents still missing, 4 business name. The body must not start or
// end with a variable: Meta refuses that.

export const DOCS_TEMPLATE_NAME = 'document_request'

export const DOCS_TEMPLATE_BODY =
  'Dear {{1}},\n\nTo continue with your {{2}}, we still need these documents: {{3}}.\n\nYou can reply here with photos or PDFs, or upload them securely with the button below.\n\nThank you,\nThe {{4}} team.'

export const DOCS_TEMPLATE_SAMPLES = ['Anu', 'GST registration', 'PAN card, Aadhaar card and Rent agreement', 'Legalright']

/** The template as sent to /api/whatsapp/templates/submit. */
export function docsTemplatePayload(docsBase: string, buttonText: string) {
  return {
    name: DOCS_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: DOCS_TEMPLATE_BODY,
    sample_values: { body: DOCS_TEMPLATE_SAMPLES },
    buttons: [
      {
        type: 'URL' as const,
        text: buttonText,
        url: `${docsBase}{{1}}`,
        example: `${docsBase}x7Kq2mVb9TzR4LwPa1NcYe`,
      },
    ],
  }
}
