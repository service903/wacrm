/**
 * Google Sheets integration.
 *
 * No Google sign-in or Google app review: the customer pastes a small
 * Apps Script into their own sheet and deploys it as a web app. The CRM
 * registers that web-app URL as an outgoing webhook (webhook_endpoints)
 * for the events they pick; the script appends one row per event to a
 * tab named after the event.
 *
 * Apps Script can't read request headers, so it can't check our HMAC
 * signature. Instead the URL carries a random `key` that the script
 * compares with the copy pasted into it.
 */

import type { WebhookEvent } from "@/lib/webhooks/events";

/** Events a sheet can receive, in the order the settings page lists them. */
export const SHEET_EVENTS = [
  "contact.created",
  "form.submitted",
  "ad.lead",
  "facebook.lead",
  "payment.received",
  "message.received",
] as const satisfies
  readonly WebhookEvent[];
export type SheetEvent = (typeof SHEET_EVENTS)[number];

/** Tab name for each event (the script falls back to the event name). */
export const SHEET_TABS: Record<SheetEvent | "test", string> = {
  "contact.created": "New contacts",
  "form.submitted": "Form responses",
  "ad.lead": "Ad leads",
  "facebook.lead": "Facebook leads",
  "payment.received": "Payments",
  "message.received": "Messages",
  test: "Connection test",
};

const KEY_RE = /^[A-Za-z0-9_-]{24,64}$/;

export function isSheetKey(key: unknown): key is string {
  return typeof key === "string" && KEY_RE.test(key);
}

/** Random URL-safe key (browser or Node). */
export function generateSheetKey(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Validate the pasted web-app URL. Must be a deployed Apps Script web
 * app: https://script.google.com/macros/s/<id>/exec
 */
export function parseWebAppUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== "script.google.com") return null;
  if (!/^\/macros\/s\/[A-Za-z0-9_-]{10,200}\/exec$/.test(u.pathname)) return null;
  return `https://script.google.com${u.pathname}`;
}

/** The URL the CRM posts to: the web app plus the shared key. */
export function deliveryUrl(webAppUrl: string, key: string): string {
  return `${webAppUrl}?key=${encodeURIComponent(key)}`;
}

/** The web-app URL with the key hidden, for display. */
export function maskedSheetUrl(url: string): string {
  try {
    const u = new URL(url);
    const id = u.pathname.split("/")[3] ?? "";
    return `script.google.com/…/${id.slice(0, 6)}…${id.slice(-4)}`;
  } catch {
    return "Google Sheet";
  }
}

/** The Apps Script the customer pastes into their sheet. */
export function buildAppsScript(key: string): string {
  if (!isSheetKey(key)) throw new Error("Invalid sheet key");
  return `/**
 * Legalright CRM > Google Sheets
 *
 * Paste this into Extensions > Apps Script of your Google Sheet, then
 * Deploy > New deployment > Web app (Execute as: Me, Who has access:
 * Anyone). Each CRM event becomes a new row in its own tab.
 * Keep the KEY secret: it is what lets the CRM write to this sheet.
 */
const KEY = '${key}';

const TABS = ${JSON.stringify(SHEET_TABS, null, 2)};

function doPost(e) {
  if (!e || !e.parameter || e.parameter.key !== KEY) {
    return reply({ ok: false, error: 'wrong key' });
  }
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply({ ok: false, error: 'bad json' });
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var name = TABS[body.event] || String(body.event || 'Events');
    var sheet = ss.getSheetByName(name) || ss.insertSheet(name);

    var row = { 'Received at': body.occurred_at ? new Date(body.occurred_at) : new Date() };
    flatten(body.data || {}, row);

    var headers = sheet.getLastRow() > 0
      ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      : [];
    Object.keys(row).forEach(function (k) {
      if (headers.indexOf(k) === -1) headers.push(k);
    });
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.appendRow(headers.map(function (h) {
      return row[h] === undefined ? '' : safe(row[h]);
    }));
  } finally {
    lock.releaseLock();
  }
  return reply({ ok: true });
}

// Nested objects (form answers, files) become their own columns.
function flatten(obj, out) {
  Object.keys(obj).forEach(function (k) {
    var v = obj[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flatten(v, out);
    } else {
      out[label(k)] = Array.isArray(v) ? v.join(', ') : v;
    }
  });
}

// contact_name > Contact name
function label(k) {
  var s = String(k).replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Text from customers must never run as a spreadsheet formula.
function safe(v) {
  if (typeof v === 'string' && /^[=+\\-@]/.test(v)) return "'" + v;
  return v === null ? '' : v;
}

function reply(o) {
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
}
