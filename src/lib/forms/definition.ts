/**
 * CRM-built WhatsApp forms - the editable model.
 *
 * A form is a list of pages, each with fields. The CRM stores this model
 * (crm_forms.definition) and converts it to Meta's Flow JSON on publish
 * (./flow-json.ts). Limits below are Meta's Flow JSON component limits,
 * enforced here so a form that validates in the CRM also passes Meta's
 * validation.
 *
 * Pure module: shared by the builder UI and the API routes.
 */

export const FIELD_TYPES = [
  "short_text",
  "long_text",
  "email",
  "phone",
  "number",
  "date",
  "dropdown",
  "single_choice",
  "multi_choice",
  "consent",
  "document",
  "photo",
  "paragraph",
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

/** Answer formats WhatsApp checks as the customer types. */
export const TEXT_CHECKS = {
  /** Income tax acknowledgement number. */
  itr_ack: { pattern: "^[0-9]{15}$", hint: "15 digits, no spaces" },
  pan: { pattern: "^[A-Za-z]{5}[0-9]{4}[A-Za-z]$", hint: "10 characters, for example ABCDE1234F" },
  /** Rupees, commas allowed, minus for a loss. */
  amount: { pattern: "^-?[0-9][0-9,]{0,17}([.][0-9]{1,2})?$", hint: "Numbers only" },
} as const;
export type TextCheck = keyof typeof TEXT_CHECKS;

export interface FormField {
  /** Stable key: the answer's name in the response (`company_name`). */
  key: string;
  type: FieldType;
  /** The question. For `paragraph`, the text shown. */
  label: string;
  required: boolean;
  /** Small hint under the field (not for choice lists / paragraph). */
  helper?: string;
  /** Choice options (dropdown / single_choice / multi_choice). */
  options?: string[];
  /** Short text only: WhatsApp refuses an answer that doesn't fit (see TEXT_CHECKS). */
  check?: TextCheck;
  /** Document uploads only: the customer can pick PDF files and nothing else. */
  pdfOnly?: boolean;
  /** Save the answer into this CRM custom field. */
  customFieldId?: string | null;
}

export interface FormPage {
  title: string;
  fields: FormField[];
}

export interface FormDefinition {
  pages: FormPage[];
  /** Label of the final button. */
  submitLabel: string;
  /** Chat message sent with the form from the inbox (optional; a default is used when empty). */
  sendMessage?: string;
  /** Button on that chat message that opens the form (optional). */
  sendButton?: string;
  /**
   * Sent by the CRM to the customer right after they submit (optional;
   * empty sends nothing). Supports {{name}}, {{form}} and {{field_key}}.
   * Not part of the Meta Flow, so changing it needs no republish.
   */
  thankYouMessage?: string;
  /**
   * Top of the first page: the account's banner picture, the form name
   * and `intro`. On unless set to false.
   */
  showHeader?: boolean;
  /** One or two lines about the form, under its name (optional). */
  intro?: string;
}

/** Prefilled on new forms; the owner can edit or clear it. */
export const DEFAULT_THANK_YOU =
  "Dear {{name}},\n\nThank you, we have received your details for *{{form}}*. Our team will contact you shortly.";

/** Shown under a phone question; WhatsApp requires a hint when the answer is checked. */
export const PHONE_HINT = "10 digit mobile number, no spaces";

export const FORM_CATEGORIES = [
  "LEAD_GENERATION",
  "SIGN_UP",
  "APPOINTMENT_BOOKING",
  "CONTACT_US",
  "CUSTOMER_SUPPORT",
  "SURVEY",
  "OTHER",
] as const;
export type FormCategory = (typeof FORM_CATEGORIES)[number];

/** Meta's per-component label limits (Flow JSON 7.x). */
export const LABEL_MAX: Record<FieldType, number> = {
  short_text: 20,
  email: 20,
  phone: 20,
  number: 20,
  long_text: 20,
  dropdown: 20,
  single_choice: 30,
  multi_choice: 30,
  date: 40,
  consent: 120,
  document: 80,
  photo: 80,
  paragraph: 4096,
};

export const LIMITS = {
  formName: 60,
  pageTitle: 30,
  maxPages: 10,
  maxFieldsPerPage: 20,
  helper: 80,
  optionTitle: 30,
  maxOptions: { dropdown: 200, single_choice: 20, multi_choice: 20 } as Record<string, number>,
  submitLabel: 35,
  sendMessage: 1024,
  sendButton: 30,
  thankYouMessage: 1024,
  intro: 300,
  consentPerPage: 5,
} as const;

export const CHOICE_TYPES: ReadonlySet<FieldType> = new Set(["dropdown", "single_choice", "multi_choice"]);
export const UPLOAD_TYPES: ReadonlySet<FieldType> = new Set(["document", "photo"]);
/** Types whose helper text Meta supports. */
export const HELPER_TYPES: ReadonlySet<FieldType> = new Set([
  "short_text", "long_text", "email", "phone", "number", "date", "document", "photo",
]);

/** `Company name` > `company_name` (letters, digits, underscores; starts with a letter). */
export function slugifyKey(label: string): string {
  const base = label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  if (!base) return "field";
  return /^[a-z]/.test(base) ? base : `f_${base}`;
}

/** A key derived from `label`, unique among `taken`. */
export function uniqueKey(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = slugifyKey(label);
  if (!used.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const k = `${base}_${i}`;
    if (!used.has(k)) return k;
  }
  return `${base}_${Date.now()}`;
}

export function allFields(def: FormDefinition): FormField[] {
  return def.pages.flatMap((p) => p.fields);
}

export type ValidationResult = { ok: true } | { ok: false; errors: string[] };

const KEY_RE = /^[a-z][a-z0-9_]{0,59}$/;

/**
 * Check a definition against Meta's rules. Returns every problem found,
 * phrased for the person building the form.
 */
export function validateDefinition(raw: unknown): ValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") return { ok: false, errors: ["The form is empty."] };
  const def = raw as Partial<FormDefinition>;

  if (typeof def.submitLabel !== "string" || !def.submitLabel.trim()) {
    errors.push("The submit button needs a label.");
  } else if (def.submitLabel.length > LIMITS.submitLabel) {
    errors.push(`The submit button label can be at most ${LIMITS.submitLabel} characters.`);
  }

  if (typeof def.sendMessage === "string" && def.sendMessage.length > LIMITS.sendMessage) {
    errors.push(`The message sent with the form can be at most ${LIMITS.sendMessage} characters.`);
  }
  if (typeof def.thankYouMessage === "string" && def.thankYouMessage.length > LIMITS.thankYouMessage) {
    errors.push(`The message after submission can be at most ${LIMITS.thankYouMessage} characters.`);
  }
  if (typeof def.intro === "string" && def.intro.length > LIMITS.intro) {
    errors.push(`The text about the form can be at most ${LIMITS.intro} characters.`);
  }
  if (typeof def.sendButton === "string" && def.sendButton.length > LIMITS.sendButton) {
    errors.push(`The button that opens the form can be at most ${LIMITS.sendButton} characters.`);
  }

  if (!Array.isArray(def.pages) || def.pages.length === 0) {
    return { ok: false, errors: [...errors, "Add at least one page."] };
  }
  if (def.pages.length > LIMITS.maxPages) {
    errors.push(`A form can have at most ${LIMITS.maxPages} pages.`);
  }

  const keys = new Set<string>();
  let inputCount = 0;

  def.pages.forEach((page, pi) => {
    const where = `Page ${pi + 1}`;
    if (!page || typeof page !== "object") {
      errors.push(`${where} is invalid.`);
      return;
    }
    if (typeof page.title !== "string" || !page.title.trim()) {
      errors.push(`${where} needs a title.`);
    } else if (page.title.length > LIMITS.pageTitle) {
      errors.push(`${where}: the title can be at most ${LIMITS.pageTitle} characters.`);
    }
    const fields = Array.isArray(page.fields) ? page.fields : [];
    if (fields.length === 0) errors.push(`${where} has no questions.`);
    if (fields.length > LIMITS.maxFieldsPerPage) {
      errors.push(`${where} has more than ${LIMITS.maxFieldsPerPage} questions.`);
    }

    const uploads = fields.filter((f) => f && UPLOAD_TYPES.has(f.type));
    if (uploads.length > 1) {
      errors.push(`${where}: WhatsApp allows only one upload (document or photo) per page. Move the others to another page.`);
    }
    if (fields.filter((f) => f?.type === "consent").length > LIMITS.consentPerPage) {
      errors.push(`${where}: at most ${LIMITS.consentPerPage} consent checkboxes per page.`);
    }

    fields.forEach((f, fi) => {
      const fw = `${where}, question ${fi + 1}`;
      if (!f || typeof f !== "object" || !FIELD_TYPES.includes(f.type)) {
        errors.push(`${fw} has an unknown type.`);
        return;
      }
      if (typeof f.label !== "string" || !f.label.trim()) {
        errors.push(`${fw} needs ${f.type === "paragraph" ? "some text" : "a question"}.`);
      } else if (f.label.length > LABEL_MAX[f.type]) {
        errors.push(`${fw}: "${f.label.slice(0, 40)}" is too long. WhatsApp allows ${LABEL_MAX[f.type]} characters here; put the rest in the hint.`);
      }
      if (f.type === "paragraph") return;

      inputCount++;
      if (typeof f.key !== "string" || !KEY_RE.test(f.key)) {
        errors.push(`${fw} has an invalid key.`);
      } else if (keys.has(f.key)) {
        errors.push(`${fw}: the key "${f.key}" is used twice.`);
      } else {
        keys.add(f.key);
      }
      if (f.helper && f.helper.length > LIMITS.helper) {
        errors.push(`${fw}: the hint can be at most ${LIMITS.helper} characters.`);
      }
      if (CHOICE_TYPES.has(f.type)) {
        const opts = cleanOptions(f.options);
        if (opts.length === 0) {
          errors.push(`${fw} needs at least one option.`);
        }
        const max = LIMITS.maxOptions[f.type];
        if (opts.length > max) errors.push(`${fw}: at most ${max} options.`);
        if (opts.some((o) => o.length > LIMITS.optionTitle)) {
          errors.push(`${fw}: each option can be at most ${LIMITS.optionTitle} characters.`);
        }
        if (new Set(opts.map((o) => o.toLowerCase())).size !== opts.length) {
          errors.push(`${fw} has the same option twice.`);
        }
      }
    });
  });

  if (inputCount === 0) errors.push("Add at least one question the customer answers.");
  return errors.length ? { ok: false, errors } : { ok: true };
}

/** Options as sent to Meta: trimmed, blank lines dropped. */
export function cleanOptions(options: unknown): string[] {
  return Array.isArray(options)
    ? options.map((o) => (typeof o === "string" ? o.trim() : "")).filter(Boolean)
    : [];
}

/** Stable id for a choice option, sent back in the response. */
export function optionId(index: number, title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return `${index}_${slug || "option"}`;
}

export function emptyDefinition(): FormDefinition {
  return {
    submitLabel: "Submit",
    thankYouMessage: DEFAULT_THANK_YOU,
    pages: [{ title: "Your details", fields: [] }],
  };
}

/** A new field of `type`, with a key unique in `def`. */
export function newField(type: FieldType, def: FormDefinition): FormField {
  const defaults: Record<FieldType, string> = {
    short_text: "Your answer",
    long_text: "Details",
    email: "Email",
    phone: "Mobile number",
    number: "Number",
    date: "Date",
    dropdown: "Choose one",
    single_choice: "Choose one",
    multi_choice: "Choose all that apply",
    consent: "I agree to be contacted about my enquiry",
    document: "Upload document",
    photo: "Upload photo",
    paragraph: "Please fill in the details below.",
  };
  const label = defaults[type];
  return {
    key: uniqueKey(label, allFields(def).map((f) => f.key)),
    type,
    label,
    required: type !== "paragraph" && type !== "consent",
    ...(type === "phone" ? { helper: PHONE_HINT } : {}),
    ...(CHOICE_TYPES.has(type) ? { options: ["Option 1", "Option 2"] } : {}),
  };
}
