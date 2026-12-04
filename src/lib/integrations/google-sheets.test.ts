import { describe, expect, it } from "vitest";

import {
  buildAppsScript,
  deliveryUrl,
  formTabName,
  generateSheetKey,
  isSheetKey,
  keyFromDeliveryUrl,
  sheetRowLink,
  maskedSheetUrl,
  parseWebAppUrl,
} from "./google-sheets";
import { isAppsScriptUrl, isDelivered } from "@/lib/webhooks/deliver";

const WEB_APP = "https://script.google.com/macros/s/AKfycbx1234567890abcdef/exec";

/**
 * Run the generated Apps Script against an in-memory spreadsheet, so the
 * real script text is exercised - not a copy of its logic.
 */
interface FakeDrive {
  /** Download URL > file bytes name; missing means the fetch fails. */
  downloads?: Record<string, boolean>;
  /** Make folder lookups throw (no Drive permission). */
  noDrive?: boolean;
}

function runScript(key: string, requestKey: string, body: unknown, drive: FakeDrive = {}) {
  const sheets = new Map<string, unknown[][]>();
  const files: Array<{ path: string; name: string }> = [];
  const sheetApi = (name: string) => {
    const rows = sheets.get(name)!;
    return {
      getLastRow: () => rows.length,
      getLastColumn: () => (rows[0] ?? []).length,
      getRange: (r: number, c: number, _nr?: number, n?: number) => ({
        getValues: () => [rows[0].slice(0, n)],
        setValues: (v: unknown[][]) => {
          rows[0] = v[0];
          return { setFontWeight: () => undefined };
        },
        setValue: (v: unknown) => {
          rows[r - 1][c - 1] = v;
        },
      }),
      setFrozenRows: () => undefined,
      getSheetId: () => [...sheets.keys()].indexOf(name) + 100,
      appendRow: (r: unknown[]) => rows.push(r),
    };
  };
  const folder = (path: string) => ({
    getFoldersByName: (name: string) => ({
      hasNext: () => false,
      next: () => folder(`${path}/${name}`),
    }),
    createFolder: (name: string) => folder(`${path}/${name}`),
    createFile: (blob: { name: string }) => {
      files.push({ path, name: blob.name });
      return { getUrl: () => `https://drive.google.com/file/${files.length}` };
    },
    getName: () => path,
  });
  const DriveApp = {
    getFileById: () => {
      if (drive.noDrive) throw new Error("no permission");
      return { getParents: () => ({ hasNext: () => true, next: () => folder("My Drive") }) };
    },
    getRootFolder: () => folder("My Drive"),
  };
  const UrlFetchApp = {
    fetch: (url: string) => {
      if (!drive.downloads?.[url]) return { getResponseCode: () => 403 };
      return {
        getResponseCode: () => 200,
        getBlob: () => {
          const blob = { name: "", setName: (n: string) => ((blob.name = n), blob) };
          return blob;
        },
      };
    },
  };
  const SpreadsheetApp = {
    getActiveSpreadsheet: () => ({
      getId: () => "sheet-id",
      getName: () => "Leads",
      getSheetByName: (n: string) => (sheets.has(n) ? sheetApi(n) : null),
      insertSheet: (n: string) => {
        sheets.set(n, []);
        return sheetApi(n);
      },
    }),
  };
  const LockService = { getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }) };
  const ContentService = {
    MimeType: { JSON: "json" },
    createTextOutput: (s: string) => ({ setMimeType: () => JSON.parse(s) }),
  };
  const run = new Function(
    "SpreadsheetApp",
    "LockService",
    "ContentService",
    "DriveApp",
    "UrlFetchApp",
    "e",
    `${buildAppsScript(key)}\nreturn doPost(e);`,
  );
  const result = run(SpreadsheetApp, LockService, ContentService, DriveApp, UrlFetchApp, {
    parameter: { key: requestKey },
    postData: { contents: JSON.stringify(body) },
  });
  return { result, sheets, files };
}

describe("keys and URLs", () => {
  it("generates valid keys", () => {
    const k = generateSheetKey();
    expect(isSheetKey(k)).toBe(true);
    expect(generateSheetKey()).not.toBe(k);
    expect(isSheetKey("short")).toBe(false);
    expect(isSheetKey("has spaces in it but is long enough!!")).toBe(false);
  });

  it("accepts only deployed Apps Script web apps", () => {
    expect(parseWebAppUrl(` ${WEB_APP}?foo=1 `)).toBe(WEB_APP);
    expect(parseWebAppUrl("https://script.google.com/macros/s/AKfycbx1234567890abcdef/dev")).toBeNull();
    expect(parseWebAppUrl("https://evil.com/macros/s/AKfycbx1234567890abcdef/exec")).toBeNull();
    expect(parseWebAppUrl("http://script.google.com/macros/s/AKfycbx1234567890abcdef/exec")).toBeNull();
    expect(parseWebAppUrl(42)).toBeNull();
  });

  it("adds and hides the key", () => {
    const url = deliveryUrl(WEB_APP, "abc_DEF-123456789012345678901");
    expect(url).toBe(`${WEB_APP}?key=abc_DEF-123456789012345678901`);
    expect(maskedSheetUrl(url)).not.toContain("key");
  });

  it("counts an Apps Script redirect as delivered, nothing else", () => {
    expect(isAppsScriptUrl(`${WEB_APP}?key=x`)).toBe(true);
    expect(isDelivered(`${WEB_APP}?key=x`, 302)).toBe(true);
    expect(isDelivered("https://example.com/hook", 302)).toBe(false);
    expect(isDelivered("https://example.com/hook", 204)).toBe(true);
    expect(isDelivered(`${WEB_APP}?key=x`, 500)).toBe(false);
  });
});

describe("the generated Apps Script", () => {
  const key = "k".repeat(32);

  it("rejects a wrong key and writes nothing", () => {
    const { result, sheets } = runScript(key, "wrong", { event: "test", data: {} });
    expect(result).toEqual({ ok: false, error: "wrong key" });
    expect(sheets.size).toBe(0);
  });

  it("writes one row per event under readable headers", () => {
    const { result, sheets } = runScript(key, key, {
      event: "contact.created",
      occurred_at: "2026-12-01T10:00:00.000Z",
      data: { contact_name: "Anu", contact_phone: "+919000000000" },
    });
    expect(result).toEqual({ ok: true });
    const rows = sheets.get("New contacts")!;
    expect(rows[0]).toEqual(["Received at", "Contact name", "Contact phone"]);
    expect(rows[1].slice(1)).toEqual(["Anu", "'+919000000000"]);
  });

  const formEvent = (data: Record<string, unknown>) => ({
    event: "form.submitted",
    occurred_at: "2026-12-01T10:00:00.000Z",
    data: { contact_id: "c1", contact_name: "Anu", contact_phone: "+919000000000", ...data },
  });

  it("gives each form its own tab, customer details first", () => {
    const { result, sheets } = runScript(
      key,
      key,
      formEvent({
        form: "Visa enquiry",
        answers: { Country: "Canada", "Visa types": "Work, Study", Name: "Anu Thomas", Phone: "9000000000" },
      }),
    );
    // The script says where it wrote, so the chat can link to the row.
    expect(result).toEqual({ ok: true, spreadsheet_id: "sheet-id", gid: 100, row: 2 });
    const rows = sheets.get("Form: Visa enquiry")!;
    expect(rows[0]).toEqual([
      "Received at",
      "Form",
      "WhatsApp name",
      "Phone",
      "Country",
      "Visa types",
      "Name",
      "Phone (answer)",
      "Contact id",
    ]);
    expect(rows[1].slice(1)).toEqual([
      "Visa enquiry",
      "Anu",
      "'+919000000000",
      "Canada",
      "Work, Study",
      "Anu Thomas",
      "9000000000",
      "c1",
    ]);
  });

  it("copies uploads to Drive and links them in the row", () => {
    const { sheets, files } = runScript(
      key,
      key,
      formEvent({
        form: "Company incorporation",
        answers: { Country: "India" },
        uploads: [
          { question: "Passport", file_name: "front.jpg", status: "saved", crm_link: "https://crm/api/files/a", download_url: "https://dl/1" },
          { question: "Passport", file_name: "back.jpg", status: "saved", crm_link: "https://crm/api/files/b", download_url: "https://dl/2" },
          { question: "Country", file_name: "proof.pdf", status: "saved", crm_link: "https://crm/api/files/c", download_url: "https://dl/expired" },
          { question: "PAN", file_name: "pan.pdf", status: "failed", crm_link: null, download_url: null },
        ],
      }),
      { downloads: { "https://dl/1": true, "https://dl/2": true } },
    );
    const rows = sheets.get("Form: Company incorporation")!;
    expect(rows[0]).toEqual([
      "Received at", "Form", "WhatsApp name", "Phone", "Country", "Passport", "Country (file)", "PAN", "Contact id",
    ]);
    expect(rows[1][5]).toBe("https://drive.google.com/file/1\nhttps://drive.google.com/file/2");
    // A download that fails keeps the CRM link; a file that never arrived says so.
    expect(rows[1][6]).toBe("https://crm/api/files/c");
    expect(rows[1][7]).toBe("Download failed (pan.pdf)");
    expect(files).toEqual([
      { path: "My Drive/Leads uploads/Company incorporation/Anu +919000000000", name: "front.jpg" },
      { path: "My Drive/Leads uploads/Company incorporation/Anu +919000000000", name: "back.jpg" },
    ]);
  });

  it("keeps CRM links when Drive is not allowed", () => {
    const { sheets, files } = runScript(
      key,
      key,
      formEvent({
        form: "Visa enquiry",
        uploads: [{ question: "CV", file_name: "cv.pdf", status: "saved", crm_link: "https://crm/api/files/cv", download_url: "https://dl/cv" }],
      }),
      { noDrive: true, downloads: { "https://dl/cv": true } },
    );
    expect(sheets.get("Form: Visa enquiry")![1][4]).toBe("https://crm/api/files/cv");
    expect(files).toEqual([]);
  });

  it("still handles the older payload without uploads or a form name", () => {
    const { sheets } = runScript(
      key,
      key,
      formEvent({ answers: { Country: "Canada" }, files: { CV: "https://crm/api/files/cv" } }),
    );
    const rows = sheets.get("Form responses")!;
    expect(rows[0]).toEqual(["Received at", "Form", "WhatsApp name", "Phone", "Country", "CV", "Contact id"]);
    expect(rows[1][5]).toBe("https://crm/api/files/cv");
  });

  it("builds the row link only from checked parts", () => {
    const id = "1p7BkPjTO0rYi5Pzib36ATrwWUXTuufhbd99bk06I6VM";
    expect(sheetRowLink({ ok: true, spreadsheet_id: id, gid: 2053257, row: 5 })).toBe(
      `https://docs.google.com/spreadsheets/d/${id}/edit#gid=2053257&range=A5`,
    );
    expect(sheetRowLink({ ok: true, spreadsheet_id: "../evil", gid: 1, row: 2 })).toBeNull();
    expect(sheetRowLink({ ok: true, spreadsheet_id: id, gid: "1", row: 2 })).toBeNull();
    expect(sheetRowLink({ ok: true, spreadsheet_id: id, gid: 1, row: 1 })).toBeNull();
    expect(sheetRowLink({ ok: false, spreadsheet_id: id, gid: 1, row: 2 })).toBeNull();
    expect(sheetRowLink({ ok: true })).toBeNull();
    expect(sheetRowLink(null)).toBeNull();
  });

  it("names form tabs safely", () => {
    expect(formTabName("Visa / PR: enquiry?")).toBe("Form: Visa PR enquiry");
    expect(formTabName(null)).toBe("Form responses");
    expect(keyFromDeliveryUrl(`${WEB_APP}?key=${key}`)).toBe(key);
    expect(keyFromDeliveryUrl(`${WEB_APP}?key=bad`)).toBeNull();
  });

  it("neutralises formulas typed by customers", () => {
    const { sheets } = runScript(key, key, { event: "message.received", data: { text: "=IMPORTXML(1)" } });
    expect(sheets.get("Messages")![1][1]).toBe("'=IMPORTXML(1)");
  });
});
