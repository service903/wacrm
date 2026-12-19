import { describe, expect, it } from "vitest";

import { realName } from "@/lib/forms/placeholders";
import {
  fieldValues,
  formButtonIndex,
  formTemplates,
  templateFields,
  windowOpen,
  WINDOW_MS,
} from "@/lib/forms/send-audience";
import type { MessageTemplate } from "@/types";

const NOW = Date.parse("2026-12-19T10:00:00Z");

function tpl(over: Partial<MessageTemplate>): MessageTemplate {
  return {
    id: "t",
    user_id: "u",
    name: "gem_form",
    category: "Marketing",
    language: "en",
    body_text: "Dear {{1}}, please fill in the form.",
    sample_values: { body: ["Customer name"] },
    buttons: [{ type: "FLOW", text: "Start form", flow_id: "F1" }],
    status: "APPROVED",
    created_at: "",
    ...over,
  } as MessageTemplate;
}

describe("windowOpen", () => {
  it("is open within 24 hours of the last message from the customer", () => {
    expect(windowOpen(new Date(NOW - 60_000).toISOString(), NOW)).toBe(true);
    expect(windowOpen(new Date(NOW - WINDOW_MS - 1).toISOString(), NOW)).toBe(false);
    expect(windowOpen(null, NOW)).toBe(false);
    expect(windowOpen("not a date", NOW)).toBe(false);
  });
});

describe("formButtonIndex", () => {
  it("finds the FLOW button for one of the form's flows", () => {
    const buttons = [
      { type: "QUICK_REPLY", text: "Hi" },
      { type: "FLOW", text: "Open", flow_id: "F2" },
    ] as MessageTemplate["buttons"];
    expect(formButtonIndex(buttons, ["F1", "F2"])).toBe(1);
    expect(formButtonIndex(buttons, ["F9"])).toBe(-1);
    expect(formButtonIndex(undefined, ["F1"])).toBe(-1);
  });
});

describe("templateFields", () => {
  it("maps a greeted variable to the contact's name", () => {
    expect(templateFields(tpl({}))).toEqual(["name"]);
  });
  it("is null when a variable can't come from the contact", () => {
    expect(templateFields(tpl({ body_text: "Your order {{1}} is ready", sample_values: { body: ["#123"] } }))).toBeNull();
  });
  it("is null when the header needs a typed value", () => {
    expect(templateFields(tpl({ header_type: "text", header_content: "Hi {{1}}" }))).toBeNull();
  });
  it("accepts a template with no variables", () => {
    expect(templateFields(tpl({ body_text: "Please fill in the form.", sample_values: undefined }))).toEqual([]);
  });
});

describe("formTemplates", () => {
  it("keeps approved, fillable templates that open this form", () => {
    const list = formTemplates(
      [
        tpl({}),
        tpl({ name: "other_form", buttons: [{ type: "FLOW", text: "Go", flow_id: "X" }] }),
        tpl({ name: "pending", status: "PENDING" }),
        tpl({ name: "order", body_text: "Order {{1}}", sample_values: { body: ["#1"] } }),
      ],
      ["F1"],
    );
    expect(list.map((t) => t.name)).toEqual(["gem_form"]);
    expect(list[0]).toMatchObject({ fields: ["name"], buttonText: "Start form", language: "en" });
  });
});

describe("fieldValues", () => {
  it("fills each person's own details, with a polite fallback for no name", () => {
    expect(fieldValues(["name", "phone"], { name: "Binu Thomas", phone: "+919800000000" }, realName)).toEqual([
      "Binu Thomas",
      "+919800000000",
    ]);
    expect(fieldValues(["name"], { name: "+91 98000 00000" }, realName)).toEqual(["Sir/Madam"]);
  });
});
