import { describe, expect, it } from "vitest";

import { formatPhoneDisplay } from "./format";

describe("formatPhoneDisplay", () => {
  it("formats stored international digits", () => {
    expect(formatPhoneDisplay("447833584639")).toBe("+44 7833 584639");
    expect(formatPhoneDisplay("919526015891")).toBe("+91 95260 15891");
    expect(formatPhoneDisplay("+14155552671")).toBe("+1 415 555 2671");
  });
  it("leaves anything else alone", () => {
    expect(formatPhoneDisplay("@anu.k")).toBe("@anu.k");
    expect(formatPhoneDisplay("IN.123456789012345678")).toBe("IN.123456789012345678");
    expect(formatPhoneDisplay("")).toBe("");
    expect(formatPhoneDisplay(null)).toBe("");
    expect(formatPhoneDisplay("12")).toBe("12");
  });
});
