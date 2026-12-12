// The invite a platform operator sends to an approved sign-up email
// (Customers > New sign-ups > Send invite). Safe in the browser.

export function inviteSignupUrl(origin: string, email: string): string {
  return `${origin.replace(/\/+$/, '')}/signup?email=${encodeURIComponent(email)}`
}

export const INVITE_SUBJECT = 'Your invitation to Legalright CRM'

export function inviteMessage(origin: string, email: string): string {
  const base = origin.replace(/\/+$/, '')
  return [
    'Hi! You are invited to try Legalright CRM, the WhatsApp CRM for your business.',
    '',
    `1. Open this link: ${inviteSignupUrl(base, email)}`,
    `2. Sign up with this email: ${email}`,
    '3. Open the confirmation email we send you and tap the link.',
    '',
    `After that you can log in any time at ${base}/login`,
  ].join('\n')
}
