/**
 * Request-body checks shared by the /api/forms routes. Drafts may be
 * incomplete (full validation runs on publish), but they must have the
 * right shape and a sane size.
 */

import { FORM_CATEGORIES, type FormDefinition, LIMITS } from "./definition";

const MAX_DEFINITION_BYTES = 100_000;

export function parseFormName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  return name && name.length <= LIMITS.formName ? name : null;
}

export function parseCategory(raw: unknown): string | null {
  return typeof raw === "string" && (FORM_CATEGORIES as readonly string[]).includes(raw) ? raw : null;
}

export function parseDefinitionShape(raw: unknown): FormDefinition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const def = raw as FormDefinition;
  if (!Array.isArray(def.pages) || typeof def.submitLabel !== "string") return null;
  if (def.pages.length > LIMITS.maxPages) return null;
  for (const p of def.pages) {
    if (!p || typeof p !== "object" || typeof p.title !== "string" || !Array.isArray(p.fields)) return null;
    for (const f of p.fields) {
      if (
        !f ||
        typeof f !== "object" ||
        typeof f.key !== "string" ||
        typeof f.type !== "string" ||
        typeof f.label !== "string"
      ) {
        return null;
      }
    }
  }
  if (JSON.stringify(def).length > MAX_DEFINITION_BYTES) return null;
  return def;
}
