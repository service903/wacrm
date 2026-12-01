import { describe, expect, it } from "vitest";

import { adLabel, parseReferral } from "./referral";
import { summarizeAdLeads, type AdReferralRow } from "./summary";

describe("parseReferral", () => {
  it("reads Meta's referral object", () => {
    expect(
      parseReferral({
        source_url: "https://fb.me/abc",
        source_id: "120208",
        source_type: "ad",
        headline: "Australia PR in 2027",
        body: "Free eligibility check",
        media_type: "image",
        image_url: "https://scontent.example/img.jpg",
        ctwa_clid: "ARAkLk",
      }),
    ).toEqual({
      sourceType: "ad",
      sourceId: "120208",
      sourceUrl: "https://fb.me/abc",
      headline: "Australia PR in 2027",
      body: "Free eligibility check",
      mediaType: "image",
      mediaUrl: "https://scontent.example/img.jpg",
      ctwaClid: "ARAkLk",
    });
  });

  it("drops unsafe links and empty referrals", () => {
    expect(parseReferral({ source_id: "1", source_url: "javascript:alert(1)" })?.sourceUrl).toBeNull();
    expect(parseReferral({})).toBeNull();
    expect(parseReferral(null)).toBeNull();
    expect(parseReferral("x")).toBeNull();
  });

  it("labels ads without a headline", () => {
    expect(adLabel({ headline: null, sourceId: "99", sourceType: "post" })).toBe("Post 99");
    expect(adLabel({ headline: "Hi", sourceId: "99", sourceType: "ad" })).toBe("Hi");
  });
});

describe("summarizeAdLeads", () => {
  const row = (id: string, contact: string, ad: string, at: string, headline: string | null = null): AdReferralRow => ({
    id,
    contact_id: contact,
    conversation_id: `conv-${contact}`,
    source_type: "ad",
    source_id: ad,
    source_url: null,
    headline,
    created_at: at,
    contact: { name: `Name ${contact}`, phone: null },
  });

  it("counts distinct leads per ad and sorts by leads", () => {
    const rows = [
      row("1", "c1", "A", "2026-12-01T10:00:00Z", "Ad A"),
      row("2", "c1", "A", "2026-11-30T10:00:00Z", "Ad A"),
      row("3", "c2", "B", "2026-11-29T10:00:00Z"),
      row("4", "c3", "B", "2026-11-28T10:00:00Z"),
    ];
    const s = summarizeAdLeads(rows);
    expect(s.totalLeads).toBe(3);
    expect(s.ads.map((a) => [a.key, a.leads, a.clicks])).toEqual([
      ["B", 2, 2],
      ["A", 1, 2],
    ]);
    expect(s.ads[1].label).toBe("Ad A");
    expect(s.recent[0]).toMatchObject({ name: "Name c1", ad: "Ad A", conversationId: "conv-c1" });
  });
});
