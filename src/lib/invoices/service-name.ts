// The service a document is for, read from its lines. Pure.

/** Invoice lines that say nothing about the service. */
const GENERIC_LINE = /^(payment|advance|balance|amount|misc|miscellaneous|others?|charges?|fees?|professional fees?|service charges?)\b/i

/** Shortens a line name to a service: first part, at most 60 characters. */
function cleanService(name: string): string {
  let v = name.split(/\n| - | – | — |\(|\|/)[0].replace(/\s+/g, ' ').trim()
  if (v.length > 60) v = v.slice(0, 60).replace(/\s+\S*$/, '')
  return v.replace(/[.,;:]+$/, '')
}

/**
 * The service a customer paid for, from the invoice lines: "GST
 * registration", or "GST registration and Trademark filing". Null when
 * the lines are only generic ("Payment", "Advance").
 */
export function serviceFromItems(items: unknown): string | null {
  const names = (Array.isArray(items) ? items : [])
    .map((l) => cleanService(String((l as { name?: unknown })?.name ?? '')))
    .filter((n) => n.length >= 3 && !GENERIC_LINE.test(n))
  const unique = [...new Set(names)]
  if (unique.length === 0) return null
  if (unique.length >= 2) {
    const two = `${unique[0]} and ${unique[1]}`
    if (two.length <= 60) return two
  }
  return unique[0]
}
