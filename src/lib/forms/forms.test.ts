import { describe, expect, it } from "vitest";

import {
  type FormDefinition,
  newField,
  optionId,
  slugifyKey,
  uniqueKey,
  validateDefinition,
} from "./definition";
import { buildFlowJson, maxFileSizeKb, responseLabels, screenId } from "./flow-json";
import { parseCategory, parseDefinitionShape, parseFormName } from "./input";
import { formStatus } from "./status";
import { FORM_TEMPLATES } from "./templates";
import { parseFormResponse } from "@/lib/whatsapp/forms";

const twoPage: FormDefinition = {
  submitLabel: "Send",
  pages: [
    {
      title: "You",
      fields: [
        { key: "full_name", type: "short_text", label: "Full name", required: true, helper: "As on passport" },
        { key: "cv", type: "document", label: "Upload CV", required: false },
      ],
    },
    {
      title: "Plans",
      fields: [
        { key: "intro", type: "paragraph", label: "Almost done.", required: false },
        { key: "country", type: "dropdown", label: "Country", required: true, options: ["Australia", " Canada ", ""] },
        { key: "visa", type: "multi_choice", label: "Visa types", required: false, options: ["Work", "Study"] },
      ],
    },
  ],
};

describe("keys", () => {
  it("slugifies labels into safe keys", () => {
    expect(slugifyKey("Company name")).toBe("company_name");
    expect(slugifyKey("2nd choice?")).toBe("f_2nd_choice");
    expect(slugifyKey("!!!")).toBe("field");
  });
  it("avoids collisions", () => {
    expect(uniqueKey("Email", ["email", "email_2"])).toBe("email_3");
  });
  it("gives new fields unique keys", () => {
    const def: FormDefinition = { submitLabel: "Go", pages: [{ title: "A", fields: [] }] };
    const a = newField("email", def);
    def.pages[0].fields.push(a);
    expect(newField("email", def).key).not.toBe(a.key);
  });
});

describe("validateDefinition", () => {
  it("accepts a valid form and ignores blank option lines", () => {
    expect(validateDefinition(twoPage)).toEqual({ ok: true });
  });

  it("rejects labels over Meta's limit", () => {
    const def = structuredClone(twoPage);
    def.pages[0].fields[0].label = "What is your full legal name";
    const r = validateDefinition(def);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/20 characters/);
  });

  it("allows only one upload per page", () => {
    const def = structuredClone(twoPage);
    def.pages[0].fields.push({ key: "photo", type: "photo", label: "Photo", required: false });
    const r = validateDefinition(def);
    expect(r.ok).toBe(false);
  });

  it("rejects duplicate keys and duplicate options", () => {
    const def = structuredClone(twoPage);
    def.pages[1].fields[1].key = "full_name";
    def.pages[1].fields[2].options = ["Work", "work"];
    const r = validateDefinition(def);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors).toHaveLength(2);
  });

  it("needs at least one answerable question", () => {
    const r = validateDefinition({
      submitLabel: "Go",
      pages: [{ title: "Hi", fields: [{ key: "p", type: "paragraph", label: "Hello", required: false }] }],
    });
    expect(r.ok).toBe(false);
  });
});

describe("templates", () => {
  it.each(FORM_TEMPLATES.map((t) => [t.id, t]))("%s is valid", (_id, tpl) => {
    expect(validateDefinition(tpl.definition)).toEqual({ ok: true });
  });
});

describe("buildFlowJson", () => {
  const json = buildFlowJson(twoPage) as {
    version: string;
    screens: Array<{
      id: string;
      terminal?: boolean;
      layout: { children: Array<Record<string, unknown>> };
    }>;
  };

  it("makes one screen per page, last one terminal", () => {
    expect(json.version).toBe("7.3");
    expect(json.screens.map((s) => s.id)).toEqual(["PAGE_A", "PAGE_B"]);
    expect(json.screens[0].terminal).toBeUndefined();
    expect(json.screens[1].terminal).toBe(true);
  });

  it("navigates from page 1 and completes on the last page with every answer", () => {
    const footer1 = json.screens[0].layout.children.at(-1)!;
    expect(footer1["on-click-action"]).toEqual({
      name: "navigate",
      next: { type: "screen", name: "PAGE_B" },
      payload: {},
    });
    const footer2 = json.screens[1].layout.children.at(-1)!;
    expect(footer2.label).toBe("Send");
    expect(footer2["on-click-action"]).toEqual({
      name: "complete",
      payload: {
        full_name: "${screen.PAGE_A.form.full_name}",
        cv: "${screen.PAGE_A.form.cv}",
        country: "${form.country}",
        visa: "${form.visa}",
      },
    });
  });

  it("maps field types to Meta components", () => {
    const [name, cv] = json.screens[0].layout.children;
    expect(name).toMatchObject({ type: "TextInput", "input-type": "text", required: true, "helper-text": "As on passport" });
    expect(cv).toMatchObject({
      type: "DocumentPicker",
      "min-uploaded-documents": 0,
      "max-uploaded-documents": 10,
      "max-file-size-kb": 10240,
    });
    const [intro, country] = json.screens[1].layout.children;
    expect(intro).toEqual({ type: "TextBody", text: "Almost done." });
    expect(country["data-source"]).toEqual([
      { id: "0_Australia", title: "Australia" },
      { id: "1_Canada", title: "Canada" },
    ]);
  });

  it("keeps every upload within Meta's 100 MB total", () => {
    expect(maxFileSizeKb(10)).toBe(10240);
    expect(maxFileSizeKb(9)).toBe(11377);
    expect(maxFileSizeKb(4)).toBe(25600);
    expect(maxFileSizeKb(1)).toBe(25600);
    // Every starter form with uploads stays under the limit.
    for (const tpl of FORM_TEMPLATES) {
      let total = 0;
      for (const screen of (buildFlowJson(tpl.definition) as { screens: Array<{ layout: { children: Array<Record<string, number>> } }> }).screens) {
        for (const c of screen.layout.children) {
          const count = c["max-uploaded-documents"] ?? c["max-uploaded-photos"];
          if (count) total += count * c["max-file-size-kb"];
        }
      }
      expect(total).toBeLessThanOrEqual(102400);
    }
  });

  it("names screens past Z", () => {
    expect(screenId(25)).toBe("PAGE_Z");
    expect(screenId(26)).toBe("PAGE_AA");
  });
});

describe("responses from a CRM form", () => {
  it("uses the form's wording and option titles", () => {
    const labels = responseLabels(twoPage);
    const parsed = parseFormResponse(
      JSON.stringify({
        flow_token: "lrcrm_form:42",
        full_name: "Anu",
        country: optionId(1, "Canada"),
        visa: [optionId(0, "Work"), optionId(1, "Study")],
      }),
      labels,
    );
    expect(parsed.answers).toEqual([
      { key: "full_name", label: "Full name", value: "Anu" },
      { key: "country", label: "Country", value: "Canada" },
      { key: "visa", label: "Visa types", value: "Work, Study" },
    ]);
  });
});

describe("request parsing", () => {
  it("checks names, categories and shape", () => {
    expect(parseFormName("  Intake ")).toBe("Intake");
    expect(parseFormName("x".repeat(61))).toBeNull();
    expect(parseCategory("SURVEY")).toBe("SURVEY");
    expect(parseCategory("NOPE")).toBeNull();
    expect(parseDefinitionShape(twoPage)).not.toBeNull();
    expect(parseDefinitionShape({ pages: "x", submitLabel: "a" })).toBeNull();
    expect(parseDefinitionShape({ submitLabel: "a", pages: [{ title: "t", fields: [{}] }] })).toBeNull();
  });
});

describe("formStatus", () => {
  it("reflects Meta state and unpublished edits", () => {
    expect(formStatus({ meta_status: null, has_unpublished_changes: true })).toBe("draft");
    expect(formStatus({ meta_status: "PUBLISHED", has_unpublished_changes: false })).toBe("live");
    expect(formStatus({ meta_status: "PUBLISHED", has_unpublished_changes: true })).toBe("changes");
  });
});
