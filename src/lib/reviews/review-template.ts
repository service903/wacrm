// The Google review template that Settings > Invoices > Google reviews
// can send to Meta for approval (migration 088). Safe in the browser.
// Variables: 1 customer name, 2 business name. The same message goes to
// every customer (Google forbids asking only happy ones), with a review
// button and a private "Something wasn't right" button.

export const REVIEW_TEMPLATE_NAME = 'google_review_request'

export const REVIEW_TEMPLATE_BODY =
  'Hi {{1}}, thank you for choosing {{2}}. We would love to hear about your experience. Could you leave us a short Google review? It takes less than a minute and helps others find us. If anything was not right, please tap the button below and tell us directly.'

export const REVIEW_TEMPLATE_SAMPLES = ['Anu', 'Legalright']

/** The label of the private feedback button. Inbound taps are matched on it. */
export const ISSUE_BUTTON_TEXT = "Something wasn't right"

export function reviewTemplatePayload(reviewBase: string, buttonText: string) {
  return {
    name: REVIEW_TEMPLATE_NAME,
    category: 'Marketing' as const,
    language: 'en',
    body_text: REVIEW_TEMPLATE_BODY,
    sample_values: { body: REVIEW_TEMPLATE_SAMPLES },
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
