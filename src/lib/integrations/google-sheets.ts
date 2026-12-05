/**
 * Google Sheets integration.
 *
 * No Google sign-in or Google app review: the customer pastes a small
 * Apps Script into their own sheet and deploys it as a web app. The CRM
 * registers that web-app URL as an outgoing webhook (webhook_endpoints)
 * for the events they pick; the script appends one row per event to a
 * tab named after the event, or after the form for form answers, and
 * copies files customers upload into the sheet owner's Drive.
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
  "invoice.updated",
  "quotation.updated",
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
  "invoice.updated": "Invoices",
  "quotation.updated": "Quotations",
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

/** Bump when the script changes, so an outdated copy can be spotted. */
export const SCRIPT_VERSION = 4;

/**
 * Link to the exact row the script wrote, from its reply to a
 * form.submitted delivery: { ok, spreadsheet_id, gid, row }. Built here
 * from checked parts, never taken as a URL from the reply.
 */
export function sheetRowLink(reply: unknown): string | null {
  if (!reply || typeof reply !== "object") return null;
  const r = reply as Record<string, unknown>;
  if (r.ok !== true) return null;
  const id = r.spreadsheet_id;
  const gid = r.gid;
  const row = r.row;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(id)) return null;
  if (typeof gid !== "number" || !Number.isSafeInteger(gid) || gid < 0) return null;
  if (typeof row !== "number" || !Number.isSafeInteger(row) || row < 2) return null;
  return `https://docs.google.com/spreadsheets/d/${id}/edit#gid=${gid}&range=A${row}`;
}

/** Tab for one form's answers. */
export function formTabName(form: string | null | undefined): string {
  const name = (form ?? "").replace(/[[\]*?/\\:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
  return name ? `Form: ${name}` : SHEET_TABS["form.submitted"];
}

/**
 * The key inside a stored delivery URL, so an updated script can be
 * built for a sheet that is already connected.
 */
export function keyFromDeliveryUrl(url: string): string | null {
  try {
    const key = new URL(url).searchParams.get("key");
    return isSheetKey(key) ? key : null;
  } catch {
    return null;
  }
}

/** The Apps Script the customer pastes into their sheet. */
export function buildAppsScript(key: string): string {
  if (!isSheetKey(key)) throw new Error("Invalid sheet key");
  return `/**
 * Legalright CRM > Google Sheets (script version ${SCRIPT_VERSION})
 *
 * Paste this into Extensions > Apps Script of your Google Sheet, then
 * Deploy > New deployment > Web app (Execute as: Me, Who has access:
 * Anyone). Each CRM event becomes a new row in its own tab. Each WhatsApp
 * form gets its own tab, and files customers upload are copied into a
 * Drive folder next to this sheet. Invoices and quotations keep one row
 * each (updated when paid, accepted or cancelled) and their PDFs are
 * saved in Drive, in a folder per financial year.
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
  if (body.event === 'form.submitted') return reply(saveForm(body));
  if (body.event === 'invoice.updated' || body.event === 'quotation.updated') {
    return reply(saveDocument(body));
  }
  withLock(function () {
    var row = { 'Received at': receivedAt(body) };
    flatten(body.data || {}, row);
    writeRow(sheetFor(TABS[body.event] || String(body.event || 'Events')), row);
  });
  return reply({ ok: true });
}

// Run once from the editor (choose authorize, click Run) so Google asks
// for permission to save uploaded files in your Drive.
function authorize() {
  return DriveApp.getRootFolder().getName();
}

// One tab per form. Customer details first, then one column per
// question, then one column per upload question.
function saveForm(body) {
  var d = body.data || {};
  var form = text(d.form);
  var row = {};
  row['Received at'] = receivedAt(body);
  row['Form'] = form;
  row['WhatsApp name'] = text(d.contact_name);
  row['Phone'] = text(d.contact_phone);

  var answers = d.answers || {};
  Object.keys(answers).forEach(function (q) {
    put(row, q, answers[q], ' (answer)');
  });

  var uploads = Array.isArray(d.uploads) ? d.uploads : null;
  var groups = {};
  var order = [];
  if (uploads) {
    uploads.forEach(function (u) {
      var q = text(u.question) || 'File';
      if (!groups[q]) { groups[q] = []; order.push(q); }
      groups[q].push(u);
    });
  }
  var columns = {};
  if (uploads) {
    order.forEach(function (q) {
      columns[q] = put(row, q, groups[q].map(firstLink).join('\\n'), ' (file)');
    });
  } else if (d.files) {
    Object.keys(d.files).forEach(function (q) { put(row, q, d.files[q], ' (file)'); });
  }
  put(row, 'Contact id', text(d.contact_id), ' (CRM)');

  var sheet, rowNumber, headers;
  withLock(function () {
    sheet = sheetFor(formTab(form));
    var written = writeRow(sheet, row);
    rowNumber = written.row;
    headers = written.headers;
  });

  if (order.length) {
    var folder = null;
    try {
      folder = uploadFolder(form, (row['WhatsApp name'] + ' ' + row['Phone']).trim());
    } catch (err) {
      folder = null;
    }
    if (folder) {
      order.forEach(function (q) {
        var links = groups[q].map(function (u) { return copyToDrive(u, folder); });
        var col = headers.indexOf(columns[q]) + 1;
        if (col > 0) sheet.getRange(rowNumber, col).setValue(links.join('\\n'));
      });
    }
  }
  // Tells the CRM where the row is, so the chat can link to it.
  return {
    ok: true,
    spreadsheet_id: SpreadsheetApp.getActiveSpreadsheet().getId(),
    gid: sheet.getSheetId(),
    row: rowNumber
  };
}

// Invoices and quotations: one row per number, updated in place, and
// the PDF in <sheet name> documents / Invoices 26-27 (or Quotations).
function saveDocument(body) {
  var d = body.data || {};
  var row = d.row || {};
  if (!row.Number) return { ok: false, error: 'no number' };
  if (d.pdf) row['PDF'] = row['PDF'] || '';
  var sheet, rowNumber, headers;
  withLock(function () {
    sheet = sheetFor(TABS[body.event]);
    var written = upsertRow(sheet, row, 'Number');
    rowNumber = written.row;
    headers = written.headers;
  });
  if (d.pdf && d.pdf.download_url) {
    var link = '';
    try {
      link = savePdf(d.pdf, text(d.folder) || 'Documents');
    } catch (err) {
      link = '';
    }
    var col = headers.indexOf('PDF') + 1;
    if (link && col > 0) sheet.getRange(rowNumber, col).setValue(link);
  }
  return { ok: true };
}

// Saves the PDF, replacing an older copy of the same document.
function savePdf(pdf, folderName) {
  var res = UrlFetchApp.fetch(pdf.download_url, { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return '';
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var parents = DriveApp.getFileById(ss.getId()).getParents();
  var base = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var folder;
  withLock(function () {
    folder = child(child(base, ss.getName() + ' documents'), folderName);
  });
  var name = text(pdf.file_name) || 'document.pdf';
  var old = folder.getFilesByName(name);
  while (old.hasNext()) old.next().setTrashed(true);
  return folder.createFile(res.getBlob().setName(name)).getUrl();
}

// Updates the row whose key column matches, or adds a new row. Columns
// the update leaves out keep their value (e.g. the PDF link).
function upsertRow(sheet, row, keyName) {
  var headers = sheet.getLastRow() > 0
    ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    : [];
  Object.keys(row).forEach(function (k) {
    if (headers.indexOf(k) === -1) headers.push(k);
  });
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  var keyCol = headers.indexOf(keyName) + 1;
  var last = sheet.getLastRow();
  var at = 0;
  if (keyCol > 0 && last > 1) {
    var keys = sheet.getRange(2, keyCol, last - 1, 1).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === String(row[keyName])) { at = i + 2; break; }
    }
  }
  if (!at) {
    sheet.appendRow(headers.map(function (h) {
      return row[h] === undefined ? '' : safe(row[h]);
    }));
    return { row: sheet.getLastRow(), headers: headers };
  }
  var current = sheet.getRange(at, 1, 1, headers.length).getValues()[0];
  var values = headers.map(function (h, j) {
    return row[h] === undefined || (h === 'PDF' && row[h] === '') ? current[j] : safe(row[h]);
  });
  sheet.getRange(at, 1, 1, headers.length).setValues([values]);
  return { row: at, headers: headers };
}

// What the cell shows before (or without) the Drive copy.
function firstLink(u) {
  if (u.status === 'failed' || !u.crm_link) {
    return 'Download failed' + (u.file_name ? ' (' + u.file_name + ')' : '');
  }
  return u.crm_link;
}

function copyToDrive(u, folder) {
  if (!u.download_url) return firstLink(u);
  try {
    var res = UrlFetchApp.fetch(u.download_url, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return firstLink(u);
    var blob = res.getBlob().setName(text(u.file_name) || text(u.question) || 'file');
    return folder.createFile(blob).getUrl();
  } catch (err) {
    return firstLink(u);
  }
}

// <sheet name> uploads / <form> / <customer>, next to this sheet.
function uploadFolder(form, customer) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var parents = DriveApp.getFileById(ss.getId()).getParents();
  var base = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var folder;
  withLock(function () {
    folder = child(child(child(base, ss.getName() + ' uploads'), form || 'Forms'), customer || 'Unknown customer');
  });
  return folder;
}

function child(parent, name) {
  var found = parent.getFoldersByName(name);
  return found.hasNext() ? found.next() : parent.createFolder(name);
}

function formTab(form) {
  var name = String(form || '').replace(/[\\[\\]*?\\/\\\\:]/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 90);
  return name ? 'Form: ' + name : TABS['form.submitted'];
}

// Adds a column, renaming it when the name is already taken. Returns
// the column name used.
function put(row, name, value, suffix) {
  var col = String(name);
  if (col in row) col = col + suffix;
  var n = 2;
  var base = col;
  while (col in row) { col = base + ' ' + n; n++; }
  row[col] = Array.isArray(value) ? value.join(', ') : value;
  return col;
}

function writeRow(sheet, row) {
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
  return { row: sheet.getLastRow(), headers: headers };
}

function sheetFor(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (sheet) return sheet;
  try {
    return ss.insertSheet(name);
  } catch (err) {
    var plain = name.replace(/:/g, '');
    return ss.getSheetByName(plain) || ss.insertSheet(plain);
  }
}

function withLock(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    fn();
  } finally {
    lock.releaseLock();
  }
}

function receivedAt(body) {
  return body.occurred_at ? new Date(body.occurred_at) : new Date();
}

function text(v) {
  return v === null || v === undefined ? '' : String(v);
}

// Nested objects (answers, files) become their own columns.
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
