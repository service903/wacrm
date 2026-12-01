/**
 * Meta's Embedded Signup popup reports progress to the opening page via
 * `window.postMessage`: a JSON string of shape
 *   { type: 'WA_EMBEDDED_SIGNUP', event, data }
 * These helpers keep the parsing (and the origin check) pure so they can
 * be unit-tested apart from the browser SDK.
 */

export type SignupMessage =
  | { kind: 'finish'; phoneNumberId: string; wabaId: string }
  /** Coexistence (WhatsApp Business app) onboarding - not supported yet. */
  | { kind: 'finish_business_app'; wabaId: string | null }
  | { kind: 'cancel'; step: string | null }
  | { kind: 'error'; message: string | null }

/** True only for https://facebook.com and its subdomains. */
export function isFacebookOrigin(origin: string): boolean {
  try {
    const url = new URL(origin)
    if (url.protocol !== 'https:') return false
    return url.hostname === 'facebook.com' || url.hostname.endsWith('.facebook.com')
  } catch {
    return false
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Parse one postMessage payload; null when it isn't an Embedded Signup event. */
export function parseSignupMessage(raw: unknown): SignupMessage | null {
  let msg: unknown = raw
  if (typeof raw === 'string') {
    try {
      msg = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!msg || typeof msg !== 'object') return null
  const { type, event, data } = msg as { type?: unknown; event?: unknown; data?: unknown }
  if (type !== 'WA_EMBEDDED_SIGNUP') return null
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>

  switch (event) {
    case 'FINISH': {
      const phoneNumberId = str(d.phone_number_id)
      const wabaId = str(d.waba_id)
      if (!phoneNumberId || !wabaId) return { kind: 'error', message: null }
      return { kind: 'finish', phoneNumberId, wabaId }
    }
    case 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING':
      return { kind: 'finish_business_app', wabaId: str(d.waba_id) }
    case 'CANCEL':
      return { kind: 'cancel', step: str(d.current_step) }
    case 'ERROR':
      return { kind: 'error', message: str(d.error_message) }
    default:
      return null
  }
}
