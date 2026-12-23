/**
 * Describe a webhook call that failed the signature check, so the
 * operator can tell which app or relay sent it.
 *
 * The body is UNVERIFIED and may hold customer data. Only routing facts
 * are returned: ids that are plain digits, known-shape field names and
 * where the call came from. Never message text, customer numbers, names,
 * the signature value or any secret.
 */

const MAX_IDS = 5

function digits(value: unknown): string | null {
  return typeof value === 'string' && /^\d{5,25}$/.test(value) ? value : null
}

function word(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z_]{1,50}$/.test(value) ? value : null
}

function header(headers: Headers, name: string): string | null {
  const value = headers.get(name)
  return value ? value.replace(/[^\w .:/;()+-]/g, '').slice(0, 100) : null
}

function add(list: string[], value: string | null) {
  if (value && list.length < MAX_IDS && !list.includes(value)) list.push(value)
}

export function describeRejectedWebhook(rawBody: string, headers: Headers) {
  const signature = headers.get('x-hub-signature-256')
  const wabaIds: string[] = []
  const phoneNumberIds: string[] = []
  const fields: string[] = []
  let object: string | null = null
  let validJson = true

  try {
    const body = JSON.parse(rawBody)
    object = word(body?.object)
    for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
      add(wabaIds, digits(entry?.id))
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        add(fields, word(change?.field))
        add(phoneNumberIds, digits(change?.value?.metadata?.phone_number_id))
      }
    }
  } catch {
    validJson = false
  }

  return {
    signature: !signature
      ? 'missing'
      : /^sha256=[0-9a-f]{64}$/.test(signature)
        ? 'mismatch'
        : 'malformed',
    // Cloudflare Workers add cf-worker to every request they send.
    cfWorker: header(headers, 'cf-worker'),
    userAgent: header(headers, 'user-agent'),
    host: header(headers, 'host'),
    bytes: Buffer.byteLength(rawBody),
    validJson,
    object,
    wabaIds,
    phoneNumberIds,
    fields,
  }
}
