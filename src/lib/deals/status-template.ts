// The deal update template that Settings > Deals > Customer updates can
// send to Meta for approval (migration 086). Safe in the browser.
// Variables, in order: 1 customer name, 2 deal title, 3 the update
// (stage, plus the business's note), 4 business name. The body must not
// end with a variable: Meta refuses that.

export const STATUS_TEMPLATE_NAME = 'deal_status_update'

export const STATUS_TEMPLATE_BODY =
  'Dear {{1}},\n\nHere is a quick update on your {{2}}: {{3}}.\n\nReply to this message if you have any questions.\n\nThank you for choosing {{4}}, we appreciate your business.'

export const STATUS_TEMPLATE_SAMPLES = ['Anu', 'GST registration', 'Documents received. Next: filing on Friday', 'Legalright']

/** The template as sent to /api/whatsapp/templates/submit. */
export function statusTemplatePayload() {
  return {
    name: STATUS_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: STATUS_TEMPLATE_BODY,
    sample_values: { body: STATUS_TEMPLATE_SAMPLES },
  }
}
