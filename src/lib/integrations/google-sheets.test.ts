import { describe, expect, it } from "vitest";

import {
  buildAppsScript,
  deliveryUrl,
  generateSheetKey,
  isSheetKey,
  maskedSheetUrl,
  parseWebAppUrl,
} from "./google-sheets";
import { isAppsScriptUrl, isDelivered } from "@/lib/webhooks/deliver";

const WEB_APP = "https://script.google.com/macros/s/AKfycbx1234567890abcdef/exec";

/**
 * Run the generated Apps Script against an in-memory spreadsheet, so the
 * real script text is exercised - not a copy of its logic.
 */
function runScript(key: string, requestKey: string, body: unknown) {
  const sheets = new Map<string, unknown[][]>();
  const sheetApi = (name: string) => {
    const rows = sheets.get(name)!;
    return {
      getLastRow: () => rows.length,
      getLastColumn: () => (rows[0] ?? []).length,
      getRange: (_r: number, _c: number, _nr: number, n: number) => ({
        getValues: () => [rows[0].slice(0, n)],
        setValues: (v: unknown[][]) => {
          rows[0] = v[0];
          return { setFontWeight: () => undefined };
        },
      }),
      setFrozenRows: () => undefined,
      appendRow: (r: unknown[]) => rows.push(r),
    };
  };
  const SpreadsheetApp = {
    getActiveSpreadsheet: () => ({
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
    "e",
    `${buildAppsScript(key)}\nreturn doPost(e);`,
  );
  const result = run(SpreadsheetApp, LockService, ContentService, {
    parameter: { key: requestKey },
    postData: { contents: JSON.stringify(body) },
  });
  return { result, sheets };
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

  it("writes one row per event under readable headers, growing columns", () => {
    const occurred = "2026-12-01T10:00:00.000Z";
    const first = runScript(key, key, {
      event: "form.submitted",
      occurred_at: occurred,
      data: {
        contact_name: "Anu",
        contact_phone: "+919000000000",
        answers: { Country: "Canada", "Visa types": "Work, Study" },
        files: { CV: "https://x.supabase.co/cv.pdf" },
      },
    });
    expect(first.result).toEqual({ ok: true });
    const rows = first.sheets.get("Form responses")!;
    expect(rows[0]).toEqual(["Received at", "Contact name", "Contact phone", "Country", "Visa types", "CV"]);
    expect(rows[1].slice(1)).toEqual(["Anu", "'+919000000000", "Canada", "Work, Study", "https://x.supabase.co/cv.pdf"]);
  });

  it("neutralises formulas typed by customers", () => {
    const { sheets } = runScript(key, key, { event: "message.received", data: { text: "=IMPORTXML(1)" } });
    expect(sheets.get("Messages")![1][1]).toBe("'=IMPORTXML(1)");
  });
});
