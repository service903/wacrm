import { describe, expect, it } from "vitest";

import { TEXT_CHECKS, UPLOAD_TYPES, allFields, validateDefinition } from "./definition";
import { buildFlowJson } from "./flow-json";
import { itrAssessmentYears, itrGemDefinition } from "./itr-template";

const def = itrGemDefinition(new Date(2026, 11, 24));
type Child = Record<string, unknown>;
const screens = (buildFlowJson(def, { name: "ITR details for GeM" }) as { screens: { layout: { children: Child[] } }[] }).screens;

describe("ITR details for GeM", () => {
  it("picks the last three assessment years", () => {
    expect(itrAssessmentYears(new Date(2026, 11, 24))).toEqual([2026, 2025, 2024]);
    expect(itrAssessmentYears(new Date(2027, 5, 1))).toEqual([2026, 2025, 2024]);
    expect(itrAssessmentYears(new Date(2027, 10, 1))).toEqual([2027, 2026, 2025]);
  });

  it("is valid for WhatsApp", () => {
    expect(validateDefinition(def)).toEqual({ ok: true });
  });

  it("makes every question and both proofs mandatory for all three years", () => {
    const inputs = allFields(def).filter((f) => f.type !== "paragraph");
    expect(inputs.every((f) => f.required)).toBe(true);
    const uploads = inputs.filter((f) => UPLOAD_TYPES.has(f.type));
    expect(uploads.map((f) => f.key)).toEqual([
      "ay_2026_ack_file", "ay_2026_computation_file",
      "ay_2025_ack_file", "ay_2025_computation_file",
      "ay_2024_ack_file", "ay_2024_computation_file",
    ]);
    const pickers = screens.flatMap((s) => s.layout.children).filter((c) => c.type === "DocumentPicker");
    expect(pickers).toHaveLength(6);
    for (const p of pickers) {
      expect(p).toMatchObject({ "min-uploaded-documents": 1, "max-uploaded-documents": 1, "max-file-size-kb": 16384, "allowed-mime-types": ["application/pdf"] });
    }
  });

  it("names the year in every label, so answers are clear on their own", () => {
    for (const f of allFields(def).filter((x) => x.key.startsWith("ay_") && x.type !== "paragraph")) {
      expect(f.label).toMatch(/20\d\d-\d\d( \(PDF only\))?$/);
    }
  });

  it("checks the acknowledgement number, PAN and profit", () => {
    const ack = screens[1].layout.children.find((c) => c.name === "ay_2026_ack_no");
    expect(ack).toMatchObject({ pattern: "^[0-9]{15}$", "helper-text": expect.any(String) });
    const ok = (k: keyof typeof TEXT_CHECKS, v: string) => new RegExp(TEXT_CHECKS[k].pattern).test(v);
    expect(ok("itr_ack", "123456789012345")).toBe(true);
    expect(ok("itr_ack", "12345")).toBe(false);
    expect(ok("pan", "abcde1234f")).toBe(true);
    expect(ok("pan", "ABCD12345F")).toBe(false);
    expect(ok("amount", "-4,00,000")).toBe(true);
    expect(ok("amount", "4973595.94")).toBe(true);
    expect(ok("amount", "4 lakh")).toBe(false);
  });
});
