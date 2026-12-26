// The signing request template that Settings > Deals > Agreements and
// e-sign can send to Meta for approval (migration 089). Safe in the
// browser. Variables: 1 customer name, 2 business name, 3 document
// title. The body must not start or end with a variable.

export const SIGN_TEMPLATE_NAME = 'document_signature_request'

export const SIGN_TEMPLATE_BODY =
  'Dear {{1}},\n\n{{2}} has sent you {{3}} to review and sign.\n\nPlease tap the button below to read it and sign with your finger.\n\nReply here if you have any questions.'

export const SIGN_TEMPLATE_SAMPLES = ['Anu', 'Legalright', 'Service agreement']

export function signTemplatePayload(signBase: string, buttonText: string) {
  return {
    name: SIGN_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: SIGN_TEMPLATE_BODY,
    sample_values: { body: SIGN_TEMPLATE_SAMPLES },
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
