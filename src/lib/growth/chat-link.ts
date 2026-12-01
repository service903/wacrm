// ============================================================
// "Chat with us on WhatsApp" growth tools: wa.me links, QR codes and
// the website chat button (public/chat-widget.js). Pure, no I/O.
// ============================================================

export const WIDGET_SCRIPT_PATH = "/chat-widget.js";
export const DEFAULT_WIDGET_COLOR = "#25D366";
export const MAX_PREFILL = 500;
export const MAX_LABEL = 40;
export const MAX_GREETING = 160;

/** "+91 90745 11603" -> "919074511603". Null unless it looks like a full international number. */
export function waDigits(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** https://wa.me/919074511603?text=Hi - opens a chat with the message typed in. */
export function buildWaLink(phone: string, text?: string): string | null {
  const digits = waDigits(phone);
  if (!digits) return null;
  const message = (text ?? "").trim().slice(0, MAX_PREFILL);
  return message ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : `https://wa.me/${digits}`;
}

export function isHexColor(v: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(v);
}

export interface WidgetOptions {
  phone: string;
  text?: string;
  label?: string;
  greeting?: string;
  position?: "right" | "left";
  color?: string;
}

function attr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The <script> tag a website owner pastes before </body>. */
export function buildWidgetSnippet(origin: string, o: WidgetOptions): string | null {
  const digits = waDigits(o.phone);
  if (!digits) return null;
  const parts = [`src="${attr(origin.replace(/\/+$/, ""))}${WIDGET_SCRIPT_PATH}"`, `data-phone="${digits}"`];
  const text = (o.text ?? "").trim().slice(0, MAX_PREFILL);
  const label = (o.label ?? "").trim().slice(0, MAX_LABEL);
  const greeting = (o.greeting ?? "").trim().slice(0, MAX_GREETING);
  if (text) parts.push(`data-text="${attr(text)}"`);
  if (label) parts.push(`data-label="${attr(label)}"`);
  if (greeting) parts.push(`data-greeting="${attr(greeting)}"`);
  if (o.position === "left") parts.push(`data-position="left"`);
  if (o.color && isHexColor(o.color) && o.color.toLowerCase() !== DEFAULT_WIDGET_COLOR.toLowerCase()) {
    parts.push(`data-color="${o.color}"`);
  }
  return `<script ${parts.join(" ")} async></script>`;
}
