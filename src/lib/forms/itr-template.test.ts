import { describe, expect, it } from "vitest";

import { TEXT_CHECKS, UPLOAD_TYPES, allFields, validateDefinition } from "./definition";
import { buildFlowJson } from "./flow-json";
import { ASSESSMENT_YEARS, itrGemDefinition } from "./itr-template";

const def = itrGemDefinition();
type Child = Record<string, unknown>;
const screens = (buildFlowJson(def, { name: "ITR details for GeM" }) as { screens: { layout: { children: Child[] } }[] }).screens;

describe("ITR details for GeM", () => {
  it("lets the customer pick each assessment year, so the form never goes out of date", () => {
    expect(ASSESSMENT_YEARS[0]).toBe("2023-24");
    expect(ASSESSMENT_YEARS.at(-1)).toBe("2035-36");
    const years = allFields(def).filter((f) => f.key.endsWith("_assessment_year"));
    expect(years.map((f) => f.key)).toEqual(["year1_assessment_year", "year2_assessment_year", "year3_assessment_year"]);
    for (const f of years) expect(f).toMatchObject({ type: "dropdown", required: true, options: ASSESSMENT_YEARS });
    // No year is written anywhere else in the form.
    expect(JSON.stringify(allFields(def).map((f) => [f.label, f.helper]))).not.toMatch(/20\d\d/);
  });

  it("is valid for WhatsApp", () => {
    expect(validateDefinition(def)).toEqual({ ok: true });
  });

  it("makes every question and both proofs mandatory for all three years", () => {
    const inputs = allFields(def).filter((f) => f.type !== "paragraph");
    expect(inputs.every((f) => f.required)).toBe(true);
    const uploads = inputs.filter((f) => UPLOAD_TYPES.has(f.type));
    expect(uploads.map((f) => f.key)).toEqual([
      "year1_ack_file", "year1_computation_file",
      "year2_ack_file", "year2_computation_file",
      "year3_ack_file", "year3_computation_file",
    ]);
    const pickers = screens.flatMap((s) => s.layout.children).filter((c) => c.type === "DocumentPicker");
    expect(pickers).toHaveLength(6);
    for (const p of pickers) {
      expect(p).toMatchObject({ "min-uploaded-documents": 1, "max-uploaded-documents": 1, "max-file-size-kb": 16384, "allowed-mime-types": ["application/pdf"] });
    }
  });

  it("numbers the year in every label, so answers are clear on their own", () => {
    for (const f of allFields(def).filter((x) => x.key.startsWith("year") && x.type !== "paragraph")) {
      expect(f.label).toMatch(/^(Year [123] |Assessment year [123]$)/);
    }
  });

  it("checks the acknowledgement number, PAN and profit", () => {
    const ack = screens[1].layout.children.find((c) => c.name === "year1_ack_no");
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
