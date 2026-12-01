import { describe, expect, it } from "vitest";

import { shortRelativeTime } from "./short-relative";

const NOW = Date.parse("2026-12-01T12:00:00Z");

describe("shortRelativeTime", () => {
  it("uses compact units", () => {
    expect(shortRelativeTime(NOW - 20_000, NOW)).toBe("now");
    expect(shortRelativeTime(NOW - 5 * 60_000, NOW)).toBe("5m");
    expect(shortRelativeTime(NOW - 2 * 3_600_000, NOW)).toBe("2h");
    expect(shortRelativeTime(NOW - 3 * 86_400_000, NOW)).toBe("3d");
  });
  it("falls back to a date after a week", () => {
    expect(shortRelativeTime("2026-11-20T10:00:00Z", NOW)).toBe("20 Nov");
    expect(shortRelativeTime("2025-11-20T10:00:00Z", NOW)).toBe("20 Nov 2025");
  });
  it("handles bad input and future times", () => {
    expect(shortRelativeTime("nope", NOW)).toBe("");
    expect(shortRelativeTime(NOW + 60_000, NOW)).toBe("now");
  });
});
