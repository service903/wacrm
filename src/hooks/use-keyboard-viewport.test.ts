import { describe, expect, it } from "vitest";
import { heightAboveKeyboard } from "./use-keyboard-viewport";

describe("heightAboveKeyboard", () => {
  it("returns the visible height when a keyboard is open", () => {
    expect(heightAboveKeyboard({ layoutHeight: 844, visualHeight: 508.4, scale: 1 })).toBe(508);
  });
  it("ignores browser bars and an unchanged screen", () => {
    expect(heightAboveKeyboard({ layoutHeight: 844, visualHeight: 844, scale: 1 })).toBeNull();
    expect(heightAboveKeyboard({ layoutHeight: 844, visualHeight: 760, scale: 1 })).toBeNull();
  });
  it("ignores pinch zoom", () => {
    expect(heightAboveKeyboard({ layoutHeight: 844, visualHeight: 422, scale: 2 })).toBeNull();
  });
});
