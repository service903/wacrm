/**
 * Sending a form to contacts from the Forms page. Pure helpers:
 *
 *  - who can get the form as a free chat message (they wrote to us in the
 *    last 24 hours) and who needs an approved template;
 *  - which approved templates open this form (a FLOW button pointing at
 *    one of the form's Meta flows);
 *  - whether such a template can be filled in for each contact on its own
 *    (every body variable is the contact's name, phone or email).
 */

import type { MessageTemplate, TemplateButton } from "@/types";
import { extractTemplateVariables } from "@/lib/whatsapp/template-validators";
import { suggestVariableMappings } from "@/lib/whatsapp/template-variable-defaults";

export const WINDOW_MS = 24 * 60 * 60 * 1000;
/** Contacts per send from the Forms page; bigger lists go to Broadcasts. */
export const FORM_SEND_MAX = 50;

export type ContactField = "name" | "phone" | "email";

export function windowOpen(lastInboundAt: string | null | undefined, now = Date.now()): boolean {
  if (!lastInboundAt) return false;
  const at = Date.parse(lastInboundAt);
  return Number.isFinite(at) && now - at < WINDOW_MS;
}

/** The index of the template's button that opens one of these flows, or -1. */
export function formButtonIndex(
  buttons: TemplateButton[] | null | undefined,
  flowIds: readonly string[],
): number {
  if (!Array.isArray(buttons)) return -1;
  return buttons.findIndex(
    (b) => b?.type === "FLOW" && typeof b.flow_id === "string" && flowIds.includes(b.flow_id),
  );
}

/**
 * The contact field for each body variable, in send order, or null when a
 * variable can't be filled from the contact alone (or the header needs a
 * value typed in).
 */
export function templateFields(
  template: Pick<MessageTemplate, "body_text" | "header_type" | "header_content" | "sample_values">,
): ContactField[] | null {
  if (template.header_type === "text" && extractTemplateVariables(template.header_content ?? "").length > 0) {
    return null;
  }
  const keys = extractTemplateVariables(template.body_text ?? "");
  const mapping = suggestVariableMappings(keys, template.sample_values?.body, template.body_text);
  const fields: ContactField[] = [];
  for (const key of keys) {
    const m = mapping[key];
    if (!m) return null;
    fields.push(m.value);
  }
  return fields;
}

export interface FormTemplateOption {
  name: string;
  language: string;
  body: string;
  fields: ContactField[];
  buttonText: string;
}

/** Approved templates whose button opens this form and that fill in on their own. */
export function formTemplates(
  templates: Array<Pick<MessageTemplate, "name" | "language" | "body_text" | "buttons" | "header_type" | "header_content" | "sample_values" | "status">>,
  flowIds: readonly string[],
): FormTemplateOption[] {
  const out: FormTemplateOption[] = [];
  for (const t of templates) {
    if (t.status !== "APPROVED") continue;
    const index = formButtonIndex(t.buttons, flowIds);
    if (index < 0) continue;
    const fields = templateFields(t);
    if (!fields) continue;
    const button = t.buttons![index] as { text?: string };
    out.push({
      name: t.name,
      language: t.language ?? "en",
      body: t.body_text ?? "",
      fields,
      buttonText: button.text ?? "",
    });
  }
  return out;
}

/** The body values for one contact. A missing name becomes "Sir/Madam". */
export function fieldValues(
  fields: readonly ContactField[],
  contact: { name?: string | null; phone?: string | null; email?: string | null },
  realName: (n: string | null | undefined) => string | null,
): string[] {
  return fields.map((f) => {
    if (f === "name") return realName(contact.name) ?? "Sir/Madam";
    if (f === "phone") return contact.phone?.trim() || "-";
    return contact.email?.trim() || "-";
  });
}
