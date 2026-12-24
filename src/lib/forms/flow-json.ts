/**
 * CRM form definition > Meta Flow JSON (static flow, no data endpoint).
 *
 * One screen per page. Every page but the last ends with a "Continue"
 * footer that navigates to the next page; the last page's footer
 * completes the flow with every answer in the payload. Answers on
 * earlier pages are read with Flow JSON 4.0+ global references
 * (`${screen.PAGE_A.form.company_name}`), so nothing has to be carried
 * through navigate payloads - which Meta forbids for media pickers
 * anyway. Each payload value is a top-level string, as Meta requires
 * for picker values.
 *
 * The completion payload keys are the field keys, so a response comes
 * back as `{ flow_token, company_name: "...", passport: [...] }`.
 */

import {
  type FormDefinition,
  type FormField,
  PHONE_HINT,
  TEXT_CHECKS,
  UPLOAD_TYPES,
  allFields,
  cleanOptions,
  optionId,
} from "./definition";
import type { FlowImage } from "./banner";

/** What goes above the questions on the first page. */
export interface FormHeader {
  /** The form's name, shown large. */
  name: string;
  /** The account's banner (or logo); none shows text only. */
  image?: FlowImage | null;
}

/** Meta: TextHeading at most 80 characters. */
const HEADING_MAX = 80;
/** Shown about this wide (dp) inside the form. */
const IMAGE_WIDTH = 300;

export function headerComponents(def: FormDefinition, header: FormHeader | undefined): Json[] {
  if (!header || def.showHeader === false) return [];
  const out: Json[] = [];
  const img = header.image;
  if (img) {
    const height = Math.max(48, Math.min(180, Math.round((IMAGE_WIDTH * img.height) / img.width)));
    out.push({ type: "Image", src: img.src, width: IMAGE_WIDTH, height, "scale-type": "contain", "alt-text": header.name.slice(0, 100) });
  }
  const name = header.name.trim();
  if (name) out.push({ type: "TextHeading", text: name.slice(0, HEADING_MAX) });
  const intro = def.intro?.trim();
  if (intro) out.push({ type: "TextBody", text: intro });
  return out;
}

export const FLOW_JSON_VERSION = "7.3";

/** Meta caps a response at 10 uploaded files in total. */
const MAX_FILES_PER_RESPONSE = 10;

/**
 * Meta also caps the combined maximum size of every picker in the
 * completion payload at 100 MB (102400 KB), counting each file at its
 * `max-file-size-kb` (25600 KB when unset). So each file's limit is that
 * total shared by the most files a customer can attach, never above
 * what our own storage accepts per file.
 */
const MAX_TOTAL_UPLOAD_KB = 102400;
/** Our storage keeps files up to 16 MB, so WhatsApp must not accept larger ones. */
const MAX_FILE_KB = 16384;

export function maxFileSizeKb(totalFiles: number): number {
  return Math.min(MAX_FILE_KB, Math.floor(MAX_TOTAL_UPLOAD_KB / Math.max(1, totalFiles)));
}

/** PAGE_A, PAGE_B, … (letters only - the safest screen-id alphabet). */
export function screenId(index: number): string {
  let n = index;
  let s = "";
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `PAGE_${s}`;
}

type Json = Record<string, unknown>;

/**
 * Indian mobile: 10 digits starting 6 to 9, optionally after +91 or 0.
 * Other countries: + then 8 to 15 digits (not +91, which must be 10 digits).
 */
export const PHONE_PATTERN = "^((\\+91|0)?[6-9][0-9]{9}|\\+([1-8][0-9]{7,14}|9[02-9][0-9]{6,13}))$";

function dataSource(options: string[] | undefined): Json[] {
  return cleanOptions(options).map((title, i) => ({ id: optionId(i, title), title }));
}

function component(f: FormField, filesPerUpload: number, fileKb: number): Json {
  const helper = f.helper?.trim() ? { "helper-text": f.helper.trim() } : {};
  const check = f.type === "short_text" && f.check ? TEXT_CHECKS[f.check] : undefined;
  switch (f.type) {
    case "phone":
      // WhatsApp can't check a "phone" input, so ask for text that must
      // be a 10 digit Indian mobile (optionally +91 or 0 first), or a
      // full international number starting with +. A pattern needs a hint.
      return {
        type: "TextInput",
        name: f.key,
        label: f.label,
        "input-type": "text",
        pattern: PHONE_PATTERN,
        required: f.required,
        "helper-text": f.helper?.trim() || PHONE_HINT,
      };
    case "short_text":
    case "email":
    case "number":
      return {
        type: "TextInput",
        name: f.key,
        label: f.label,
        "input-type": f.type === "short_text" ? "text" : f.type,
        required: f.required,
        ...helper,
        // A pattern needs a hint, so there is always one.
        ...(check ? { pattern: check.pattern, "helper-text": f.helper?.trim() || check.hint } : {}),
      };
    case "long_text":
      return { type: "TextArea", name: f.key, label: f.label, required: f.required, ...helper };
    case "date":
      return { type: "DatePicker", name: f.key, label: f.label, required: f.required, ...helper };
    case "dropdown":
      return { type: "Dropdown", name: f.key, label: f.label, required: f.required, "data-source": dataSource(f.options) };
    case "single_choice":
      return { type: "RadioButtonsGroup", name: f.key, label: f.label, required: f.required, "data-source": dataSource(f.options) };
    case "multi_choice":
      return { type: "CheckboxGroup", name: f.key, label: f.label, required: f.required, "data-source": dataSource(f.options) };
    case "consent":
      return { type: "OptIn", name: f.key, label: f.label, required: f.required };
    case "document":
      return {
        type: "DocumentPicker",
        name: f.key,
        label: f.label,
        ...(f.helper?.trim() ? { description: f.helper.trim() } : {}),
        "min-uploaded-documents": f.required ? 1 : 0,
        "max-uploaded-documents": filesPerUpload,
        "max-file-size-kb": fileKb,
        ...(f.pdfOnly ? { "allowed-mime-types": ["application/pdf"] } : {}),
      };
    case "photo":
      return {
        type: "PhotoPicker",
        name: f.key,
        label: f.label,
        ...(f.helper?.trim() ? { description: f.helper.trim() } : {}),
        "photo-source": "camera_gallery",
        "min-uploaded-photos": f.required ? 1 : 0,
        "max-uploaded-photos": filesPerUpload,
        "max-file-size-kb": fileKb,
      };
    case "paragraph":
      return { type: "TextBody", text: f.label };
  }
}

/** Build the Flow JSON object. Validate the definition first. */
export function buildFlowJson(def: FormDefinition, header?: FormHeader): Json {
  const uploadCount = allFields(def).filter((f) => UPLOAD_TYPES.has(f.type)).length;
  const filesPerUpload = Math.max(1, Math.floor(MAX_FILES_PER_RESPONSE / Math.max(1, uploadCount)));
  const fileKb = maxFileSizeKb(filesPerUpload * uploadCount);
  const lastIndex = def.pages.length - 1;

  const screens = def.pages.map((page, pi) => {
    const isLast = pi === lastIndex;
    const children: Json[] = [
      ...(pi === 0 ? headerComponents(def, header) : []),
      ...page.fields.map((f) => component(f, filesPerUpload, fileKb)),
    ];

    if (isLast) {
      const payload: Record<string, string> = {};
      def.pages.forEach((p, pj) => {
        for (const f of p.fields) {
          if (f.type === "paragraph") continue;
          payload[f.key] = pj === pi ? `\${form.${f.key}}` : `\${screen.${screenId(pj)}.form.${f.key}}`;
        }
      });
      children.push({
        type: "Footer",
        label: def.submitLabel.trim(),
        "on-click-action": { name: "complete", payload },
      });
    } else {
      children.push({
        type: "Footer",
        label: "Continue",
        "on-click-action": {
          name: "navigate",
          next: { type: "screen", name: screenId(pi + 1) },
          payload: {},
        },
      });
    }

    return {
      id: screenId(pi),
      title: page.title.trim(),
      data: {},
      ...(isLast ? { terminal: true, success: true } : {}),
      layout: { type: "SingleColumnLayout", children },
    };
  });

  return { version: FLOW_JSON_VERSION, screens };
}

/**
 * How to read a response: field key > label, and option id > title, so
 * answers show the words the customer saw.
 */
export function responseLabels(def: FormDefinition): Map<string, { label: string; options: Map<string, string> }> {
  const out = new Map<string, { label: string; options: Map<string, string> }>();
  for (const f of allFields(def)) {
    if (f.type === "paragraph") continue;
    const options = new Map<string, string>();
    cleanOptions(f.options).forEach((title, i) => options.set(optionId(i, title), title));
    out.set(f.key, { label: f.label, options });
  }
  return out;
}
