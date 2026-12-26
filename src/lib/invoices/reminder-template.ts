// The payment reminder template that Settings > Invoices > Payment
// reminders can send to Meta for approval (migration 085). Safe to use
// in the browser. Variables, in order: 1 customer name, 2 invoice
// number, 3 amount, 4 due date, 5 business name. The body must not end
// with a variable: Meta refuses that.

export const REMINDER_TEMPLATE_NAME = 'payment_reminder'

export const REMINDER_TEMPLATE_BODY =
  'Dear {{1}},\n\nThis is a friendly reminder that invoice {{2}} for ₹{{3}} was due on {{4}}.\n\nYou can see the invoice and pay by UPI with the button below. If you have already paid, please ignore this message.\n\nThank you for choosing {{5}}, we appreciate your business.'

export const REMINDER_TEMPLATE_SAMPLES = ['Anu', 'INV/26-27/0012', '17,699.00', '12 Dec 2026', 'Legalright']

/** The template as sent to /api/whatsapp/templates/submit. */
export function reminderTemplatePayload(payBase: string, buttonText: string) {
  return {
    name: REMINDER_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: REMINDER_TEMPLATE_BODY,
    sample_values: { body: REMINDER_TEMPLATE_SAMPLES },
    buttons: [
      {
        type: 'URL' as const,
        text: buttonText,
        url: `${payBase}{{1}}`,
        example: `${payBase}x7Kq2mVb9TzR4LwPa1NcYe`,
      },
    ],
  }
}
