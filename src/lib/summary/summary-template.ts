// The daily summary WhatsApp template (migration 090). Safe in the
// browser. Meta does not allow line breaks inside variables, so every
// figure has its own variable and the layout lives in the body.

export const SUMMARY_TEMPLATE_NAME = 'daily_business_summary'

export const SUMMARY_TEMPLATE_BODY = [
  'Good morning! Here is your summary for {{1}}.',
  '',
  'Yesterday',
  'New leads: {{2}}',
  'New deals: {{3}}',
  'Deals won: {{4}}',
  'Payments received: {{5}}',
  '',
  'Needs attention',
  'Still to collect: {{6}}',
  'Chats waiting for a reply: {{7}}',
  'Waiting for signature: {{8}}',
  'Documents pending: {{9}}',
  'Customer problems this week: {{10}}',
  '',
  'Today',
  'Tasks due or overdue: {{11}}',
  'Appointments: {{12}}',
  '',
  'Open the CRM for the details.',
].join('\n')

export const SUMMARY_TEMPLATE_SAMPLES = [
  'Legalright, Thu 10 Dec',
  '6',
  '3',
  '2 (₹45,000)',
  '4 (₹62,500)',
  '7 invoices (₹1,20,000)',
  '2',
  '1',
  '5',
  '0',
  '3',
  '2',
]

export function summaryTemplatePayload(crmUrl: string, buttonText: string) {
  return {
    name: SUMMARY_TEMPLATE_NAME,
    category: 'Utility' as const,
    language: 'en',
    body_text: SUMMARY_TEMPLATE_BODY,
    sample_values: { body: SUMMARY_TEMPLATE_SAMPLES },
    buttons: [{ type: 'URL' as const, text: buttonText, url: crmUrl }],
  }
}
