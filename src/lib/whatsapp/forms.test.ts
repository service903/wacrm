import { describe, expect, it, vi } from "vitest";

import {
  buildFormSummary,
  flowIdFromToken,
  formFlowToken,
  humanizeFieldKey,
  humanizeOptionValue,
  matchAnswersToCustomFields,
  parseFormResponse,
  saveFormResponse,
} from "./forms";
import { validateInteractivePayload } from "./interactive";

describe("form tokens", () => {
  it("round-trips the flow id", () => {
    expect(flowIdFromToken(formFlowToken("1234567890"))).toBe("1234567890");
  });
  it("ignores tokens we didn't mint", () => {
    expect(flowIdFromToken("unused")).toBeNull();
    expect(flowIdFromToken("lrcrm_form:abc")).toBeNull();
    expect(flowIdFromToken(undefined)).toBeNull();
  });
});

describe("humanize", () => {
  it("strips Meta form-builder scaffolding from keys", () => {
    expect(humanizeFieldKey("screen_0_Full_name_0")).toBe("Full name");
    expect(humanizeFieldKey("email_address")).toBe("Email address");
    expect(humanizeFieldKey("screen_1_Occupation_3")).toBe("Occupation");
  });
  it("cleans generated option ids but keeps typed text", () => {
    expect(humanizeOptionValue("0_More_than_5_years")).toBe("More than 5 years");
    expect(humanizeOptionValue("I have 2_kids")).toBe("I have 2_kids");
    expect(humanizeOptionValue("Kochi")).toBe("Kochi");
  });
});

describe("parseFormResponse", () => {
  const responseJson = JSON.stringify({
    flow_token: "lrcrm_form:987654321",
    screen_0_Full_name_0: "Anu Thomas",
    screen_0_Age_1: 29,
    screen_0_Occupation_2: "1_Software_engineer",
    screen_0_Countries_3: ["0_Australia", "1_Canada"],
    screen_0_Agree_4: true,
    screen_1_Passport_0: [
      { file_name: "passport.pdf", mime_type: "application/pdf", sha256: "abc", id: "3631120727156756" },
    ],
  });

  it("splits answers and files and recovers the flow id", () => {
    const parsed = parseFormResponse(responseJson);
    expect(parsed.flowId).toBe("987654321");
    expect(parsed.answers).toEqual([
      { key: "screen_0_Full_name_0", label: "Full name", value: "Anu Thomas" },
      { key: "screen_0_Age_1", label: "Age", value: "29" },
      { key: "screen_0_Occupation_2", label: "Occupation", value: "Software engineer" },
      { key: "screen_0_Countries_3", label: "Countries", value: "Australia, Canada" },
      { key: "screen_0_Agree_4", label: "Agree", value: "true" },
    ]);
    expect(parsed.files).toEqual([
      {
        key: "screen_1_Passport_0",
        label: "Passport",
        mediaId: "3631120727156756",
        fileName: "passport.pdf",
        mimeType: "application/pdf",
      },
    ]);
  });

  it("never throws on junk", () => {
    expect(parseFormResponse("{not json").answers).toEqual([]);
    expect(parseFormResponse(undefined).answers).toEqual([]);
    expect(parseFormResponse("[1,2]").answers).toEqual([]);
  });

  it("rejects media ids that aren't numeric", () => {
    const parsed = parseFormResponse(
      JSON.stringify({ photo: [{ id: "../../etc", mime_type: "image/jpeg" }] }),
    );
    expect(parsed.files).toEqual([]);
  });
});

describe("buildFormSummary", () => {
  it("lists answers and files", () => {
    const text = buildFormSummary(
      "PR eligibility",
      [{ key: "k", label: "Full name", value: "Anu" }],
      [{ label: "Passport", fileName: "p.pdf", url: "https://x.supabase.co/p.pdf" }],
    );
    expect(text).toBe(
      "📋 Form submitted: PR eligibility\nFull name: Anu\n📎 Passport: p.pdf - https://x.supabase.co/p.pdf",
    );
  });
});

describe("buildFormSummary with stored files", () => {
  it("does not repeat the file name before a stored file link", () => {
    const text = buildFormSummary(
      "Upload test",
      [],
      [
        { label: "Document", fileName: "IMG_2797.HEIC", url: "https://crm.lglright.com/api/files/account-a/inbound/48615-IMG_2797.jpg" },
        { label: "PAN", fileName: "pan.pdf", url: null },
      ],
    );
    expect(text.split("\n")).toEqual([
      "📋 Form submitted: Upload test",
      "📎 Document: https://crm.lglright.com/api/files/account-a/inbound/48615-IMG_2797.jpg",
      "📎 PAN: pan.pdf (download failed)",
    ]);
  });
});

describe("matchAnswersToCustomFields", () => {
  it("matches by name ignoring case and spacing", () => {
    const matches = matchAnswersToCustomFields(
      [
        { key: "screen_0_Full_name_0", label: "Full name", value: "Anu" },
        { key: "screen_0_Occupation_1", label: "Occupation", value: "Engineer" },
        { key: "x", label: "Unmatched", value: "?" },
      ],
      [
        { id: "cf-1", field_name: "full_name" },
        { id: "cf-2", field_name: "OCCUPATION" },
      ],
    );
    expect(matches).toEqual([
      { customFieldId: "cf-1", value: "Anu" },
      { customFieldId: "cf-2", value: "Engineer" },
    ]);
  });
});

describe("saveFormResponse", () => {
  it("stores the response and upserts matching custom fields", async () => {
    const inserted: unknown[] = [];
    const upserted: unknown[] = [];
    const db = {
      from: vi.fn((table: string) => {
        if (table === "form_responses") {
          return { insert: async (row: unknown) => (inserted.push(row), { error: null }) };
        }
        if (table === "custom_fields") {
          return {
            select: () => ({
              eq: async () => ({ data: [{ id: "cf-1", field_name: "Full name" }], error: null }),
            }),
          };
        }
        return { upsert: async (rows: unknown) => (upserted.push(rows), { error: null }) };
      }),
    };
    await saveFormResponse(db, {
      accountId: "a1",
      contactId: "c1",
      conversationId: "v1",
      messageId: "m1",
      form: {
        flowId: "1",
        formName: "Intake",
        answers: [{ key: "screen_0_Full_name_0", label: "Full name", value: "Anu" }],
        files: [],
      },
    });
    expect(inserted).toHaveLength(1);
    expect(upserted).toEqual([[{ contact_id: "c1", custom_field_id: "cf-1", value: "Anu" }]]);
  });
});

describe("flow payload validation", () => {
  const base = { kind: "flow", body: "Please fill this in", flow_id: "123", cta: "Open form" };
  it("accepts a valid form message", () => {
    expect(validateInteractivePayload(base)).toEqual({ ok: true });
  });
  it("rejects a missing form or long button label", () => {
    expect(validateInteractivePayload({ ...base, flow_id: "" }).ok).toBe(false);
    expect(validateInteractivePayload({ ...base, cta: "x".repeat(31) }).ok).toBe(false);
  });
});
