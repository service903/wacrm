/**
 * Suggest contact-field mappings for a template's body variables.
 *
 * Meta stores only sample text for each variable (e.g. "Contact Name"),
 * not what the variable should be filled with — that rule lives in
 * whichever app created the template (Odoo maps {{1}} to the contact's
 * name). Reading the sample (or a named variable's key) lets the
 * broadcast wizard pre-select the obvious contact field so a send doesn't
 * go out with a placeholder typed in as fixed text. Users can still
 * change every suggestion.
 */

export interface SuggestedMapping {
  type: 'field'
  value: 'name' | 'email' | 'phone'
}

// A "name" hint that is really about a business must not become the
// contact's own name.
const NOT_A_PERSON = /company|business|firm|organi[sz]ation|brand|shop|store|product|event|course|plan/i

function suggestFor(hint: string): SuggestedMapping | null {
  if (!hint.trim()) return null
  if (/e-?mail/i.test(hint)) return { type: 'field', value: 'email' }
  if (/phone|mobile|whatsapp number/i.test(hint)) return { type: 'field', value: 'phone' }
  if (/name/i.test(hint) && !NOT_A_PERSON.test(hint)) return { type: 'field', value: 'name' }
  return null
}

/**
 * @param keys    Variable keys in template order ("1", "2" or named keys).
 * @param samples Meta's body samples, in the same order as `keys`.
 */
export function suggestVariableMappings(
  keys: string[],
  samples: string[] | undefined,
): Record<string, SuggestedMapping> {
  const out: Record<string, SuggestedMapping> = {}
  keys.forEach((key, i) => {
    const numeric = /^\d+$/.test(key)
    const sample = (numeric ? samples?.[Number(key) - 1] : samples?.[i]) ?? ''
    const hint = numeric ? sample : `${key.replace(/_/g, ' ')} ${sample}`
    const suggestion = suggestFor(hint)
    if (suggestion) out[key] = suggestion
  })
  return out
}
