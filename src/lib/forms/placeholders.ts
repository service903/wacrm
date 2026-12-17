/**
 * Placeholders in a form's chat messages (the invite sent with the form
 * and the message after submission). Pure: used in the inbox and the
 * webhook.
 *
 *   {{name}}             the contact's name
 *   {{first_name}}       the first word of it
 *   {{form}}             the form's name
 *   {{question_key}}     the customer's answer (message after submission)
 *   {{name|Sir/Madam}}   any placeholder with a fallback after "|"
 *
 * Line breaks and WhatsApp formatting (*bold*, _italic_) are kept as typed.
 */

/** Used for {{name}} / {{first_name}} when there is no real name and no "|fallback". */
export const NAME_FALLBACK = "Sir/Madam";

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_]+)\s*(?:\|([^}]*))?\}\}/g;

/**
 * A name worth addressing someone by: not empty, not a stand-in such as
 * "Customer", and not just a phone number.
 */
export function realName(name: string | null | undefined): string | null {
  const n = (name ?? "").trim();
  if (!n) return null;
  if (/^(customer|unknown|user|guest|client|n\/?a|none|null|-)$/i.test(n)) return null;
  if (/^[+\d\s()-]+$/.test(n)) return null;
  return n;
}

export interface PlaceholderValues {
  contactName: string | null;
  formName: string | null;
  /** Answers by question key (message after submission only). */
  answers?: Array<{ key: string; value: string }>;
}

export function fillFormText(template: string, vars: PlaceholderValues): string {
  const answers = new Map((vars.answers ?? []).map((a) => [a.key.toLowerCase(), a.value]));
  const name = realName(vars.contactName);
  const form = vars.formName?.trim() || null;
  return template.replace(PLACEHOLDER, (_m, raw: string, fallback: string | undefined) => {
    const key = raw.toLowerCase();
    const fb = fallback?.trim();
    let value: string | null | undefined;
    if (key === "name") value = name ?? fb ?? NAME_FALLBACK;
    else if (key === "first_name") value = (name ? name.split(/\s+/)[0] : null) ?? fb ?? NAME_FALLBACK;
    else if (key === "form") value = form ?? fb ?? "";
    else value = answers.get(key)?.trim() || fb || "";
    return value;
  });
}
