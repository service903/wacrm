// The invite a platform operator sends to an approved sign-up email
// (Customers > New sign-ups > Send invite). Safe in the browser.

export function inviteSignupUrl(origin: string, email: string): string {
  // "@" is allowed as it is in a link, and reads better than "%40".
  const address = encodeURIComponent(email).replace(/%40/g, '@')
  return `${origin.replace(/\/+$/, '')}/signup?email=${address}`
}

export const INVITE_SUBJECT = 'Your invitation to Chatzi'

export function inviteMessage(origin: string, email: string): string {
  const base = origin.replace(/\/+$/, '')
  return [
    'Hi! You are invited to try Chatzi by Legalright, the WhatsApp CRM for your business.',
    '',
    `1. Open this link: ${inviteSignupUrl(base, email)}`,
    `2. Sign up with this email: ${email}`,
    '3. Open the confirmation email we send you and tap the link.',
    '',
    `After that you can log in any time at ${base}/login`,
  ].join('\n')
}

// The same invite sent from the operator's own Chatzi inbox. A new
// message to someone who has been quiet for 24 hours must be a template
// approved by Meta. Variables: 1 name, 2 free days, 3 link, 4 email.
export const INVITE_TEMPLATE_NAME = 'chatzi_trial_invite'

export const INVITE_TEMPLATE_BODY =
  'Hi {{1}},\n\nYou are invited to try Chatzi by Legalright, the WhatsApp CRM for your business. It is free for {{2}} days, and all we ask is your honest feedback.\n\nOpen this link to start: {{3}}\nPlease sign up with this email: {{4}}\n\nThen tap the link in the confirmation email we send you. Reply here if you need any help.'

export function inviteTemplatePayload() {
  return {
    name: INVITE_TEMPLATE_NAME,
    category: 'Marketing' as const,
    language: 'en',
    body_text: INVITE_TEMPLATE_BODY,
    sample_values: { body: ['Anu', '42', 'https://crm.lglright.com/signup', 'anu@example.com'] },
  }
}

export function inviteParams(name: string, days: number, origin: string, email: string): string[] {
  return [name.trim() || 'there', String(days), inviteSignupUrl(origin, email), email]
}

/** The template wording with its blanks filled, for use inside 24 hours. */
export function inboxInviteText(params: string[]): string {
  return INVITE_TEMPLATE_BODY.replace(/\{\{(\d)\}\}/g, (_, n) => params[Number(n) - 1] ?? '')
}

/** A typed mobile number in international form; 10 digits are taken as Indian. */
export function inviteNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 10 && !raw.trim().startsWith('+')) return `+91${digits}`
  return digits.length >= 11 && digits.length <= 15 ? `+${digits}` : null
}
