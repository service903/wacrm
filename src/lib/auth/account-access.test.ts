import { describe, expect, it } from "vitest";

import {
  accessStateOf,
  blockedMessage,
  daysLeft,
  getAccountAccessState,
  graceOf,
  isBlocked,
  parseAccessUntil,
} from "./account-access";

const NOW = Date.parse("2026-12-01T10:00:00Z");

describe("accessStateOf", () => {
  it("is active with no pause and no end date", () => {
    expect(accessStateOf({}, NOW)).toBe("active");
    expect(accessStateOf(null, NOW)).toBe("active");
  });
  it("is paused whenever suspended_at is set, even with a future date", () => {
    expect(accessStateOf({ suspended_at: "2026-11-30T00:00:00Z", access_until: "2027-01-01T00:00:00Z" }, NOW)).toBe(
      "paused",
    );
  });
  it("expires once the end date and the 7 grace days have passed", () => {
    expect(accessStateOf({ access_until: "2026-11-24T09:59:59Z" }, NOW)).toBe("expired");
    expect(accessStateOf({ access_until: "2026-11-25T00:00:00Z" }, NOW)).toBe("active");
    expect(accessStateOf({ access_until: "2026-12-02T00:00:00Z" }, NOW)).toBe("active");
  });
  it("reports the grace days left", () => {
    expect(graceOf("2026-12-02T00:00:00Z", NOW)).toBeNull();
    expect(graceOf("2026-11-29T10:00:00Z", NOW)).toEqual({ pausesOn: "2026-12-06T10:00:00.000Z", daysLeft: 5 });
    expect(graceOf("2026-11-20T00:00:00Z", NOW)).toBeNull();
    expect(graceOf(null, NOW)).toBeNull();
  });
  it("ignores an unreadable date", () => {
    expect(accessStateOf({ access_until: "not a date" }, NOW)).toBe("active");
  });
});

describe("helpers", () => {
  it("blocks paused and expired only", () => {
    expect(isBlocked("active")).toBe(false);
    expect(isBlocked("paused")).toBe(true);
    expect(isBlocked("expired")).toBe(true);
  });
  it("explains each state", () => {
    expect(blockedMessage("paused")).toMatch(/paused/);
    expect(blockedMessage("expired")).toMatch(/ended/);
  });
  it("counts days left, rounding up", () => {
    expect(daysLeft(null, NOW)).toBeNull();
    expect(daysLeft("2026-12-03T09:00:00Z", NOW)).toBe(2);
    expect(daysLeft("2026-11-01T00:00:00Z", NOW)).toBe(0);
  });
  it("parses an end date as the end of that day in India", () => {
    expect(parseAccessUntil(null)).toBeNull();
    expect(parseAccessUntil("2026-12-31")).toBe("2026-12-31T18:29:59.000Z");
    expect(parseAccessUntil("31/12/2026")).toBeUndefined();
    expect(parseAccessUntil(5)).toBeUndefined();
  });
});

describe("getAccountAccessState", () => {
  const dbWith = (result: { data: unknown; error: unknown }) =>
    ({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => result }) }) }),
    }) as never;

  it("reads the account row", async () => {
    expect(await getAccountAccessState(dbWith({ data: { suspended_at: "x" }, error: null }), "a")).toBe("paused");
  });
  it("fails open when the row can't be read", async () => {
    expect(await getAccountAccessState(dbWith({ data: null, error: { message: "boom" } }), "a")).toBe("active");
  });
});
