// The Google review template that Settings > Invoices > Google reviews
// can send to Meta for approval (migration 088). Safe in the browser.
// Variables: 1 customer name, 2 business name (3 the service, in the
// service version). The same message goes to
// every customer (Google forbids asking only happy ones), with a review
// button and a private "Share a concern" button.

// "_v2" has the message in paragraphs. A new name, so the approved first
// version keeps sending while Meta looks at this one.
export const REVIEW_TEMPLATE_NAME = 'google_review_request_v2'

export const REVIEW_TEMPLATE_BODY =
  'Hi {{1}},\n\nThank you for choosing {{2}}.\n\nWe would love to hear about your experience. Could you leave us a short Google review? It takes less than a minute and helps others find us.\n\nIf you have any concern or need help, please tap the button below and we will look into it personally.'

export const REVIEW_TEMPLATE_SAMPLES = ['Anu', 'Legalright']

/** The label of the private feedback button. Inbound taps are matched on it. */
export const ISSUE_BUTTON_TEXT = 'Share a concern'
/** On templates approved earlier, which customers can still tap. */
export const OLD_ISSUE_BUTTON_TEXT = "Something wasn't right"

/**
 * The same message naming the service the customer paid for (variable 3,
 * from the invoice lines). Used instead of the plain one whenever the
 * service is known and this template is approved.
 */
export const REVIEW_SERVICE_TEMPLATE_NAME = 'google_review_service_v2'
/** The one-paragraph version, used until the new one is approved. */
export const OLD_REVIEW_SERVICE_TEMPLATE_NAME = 'google_review_service'

export const REVIEW_SERVICE_TEMPLATE_BODY =
  'Hi {{1}},\n\nThank you for choosing {{2}} for your {{3}}.\n\nWe would love to hear about your experience. Could you leave us a short Google review? It takes less than a minute and helps others find us.\n\nIf you have any concern or need help, please tap the button below and we will look into it personally.'

export const REVIEW_SERVICE_TEMPLATE_SAMPLES = ['Anu', 'Legalright', 'GST registration']

export function reviewTemplatePayload(reviewBase: string, buttonText: string, withService = false) {
  return {
    name: withService ? REVIEW_SERVICE_TEMPLATE_NAME : REVIEW_TEMPLATE_NAME,
    category: 'Marketing' as const,
    language: 'en',
    body_text: withService ? REVIEW_SERVICE_TEMPLATE_BODY : REVIEW_TEMPLATE_BODY,
    sample_values: { body: withService ? REVIEW_SERVICE_TEMPLATE_SAMPLES : REVIEW_TEMPLATE_SAMPLES },
    // Meta wants quick replies first, then link buttons.
    buttons: [
      { type: 'QUICK_REPLY' as const, text: ISSUE_BUTTON_TEXT },
      {
        type: 'URL' as const,
        text: buttonText,
        url: `${reviewBase}{{1}}`,
        example: `${reviewBase}5f0c2a9e4b1d4c8e9a7b3f6d2e1c0a9b`,
      },
    ],
  }
}
