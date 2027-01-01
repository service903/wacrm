// Deliberately simple: one @, no spaces, a dot in the domain. Resend
// does the real check; this only catches typos before we call it.
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/

/** Whether this looks like one email address. Safe to use in the browser. */
export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL_RE.test(value)
}
