import { parsePhoneNumberFromString } from "libphonenumber-js/min";

/**
 * A stored phone number as people read it: "447833584639" →
 * "+44 7833 584639", "919526015891" → "+91 95260 15891".
 *
 * Numbers are stored as international digits (no "+"). Anything that
 * isn't a recognisable phone number — a WhatsApp @username, a BSUID,
 * an empty value — comes back unchanged, so this is safe to wrap around
 * any "phone or handle" display.
 */
export function formatPhoneDisplay(value: string | null | undefined): string {
  if (!value) return "";
  const raw = value.trim();
  if (!raw || raw.startsWith("@")) return raw;
  const digits = raw.replace(/[^\d+]/g, "");
  if (!/^\+?\d{7,15}$/.test(digits)) return raw;
  const parsed = parsePhoneNumberFromString(digits.startsWith("+") ? digits : `+${digits}`);
  return parsed?.isPossible() ? parsed.formatInternational() : raw;
}
