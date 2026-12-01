import { describe, expect, it } from "vitest";

import { buildWaLink, buildWidgetSnippet, waDigits } from "./chat-link";

describe("chat links", () => {
  it("normalises the number", () => {
    expect(waDigits("+91 90745 11603")).toBe("919074511603");
    expect(waDigits("12345")).toBeNull();
    expect(waDigits(undefined)).toBeNull();
  });

  it("builds a wa.me link with the message encoded", () => {
    expect(buildWaLink("+91 90745 11603", "Hi & hello?")).toBe("https://wa.me/919074511603?text=Hi%20%26%20hello%3F");
    expect(buildWaLink("+91 90745 11603", "  ")).toBe("https://wa.me/919074511603");
    expect(buildWaLink("abc")).toBeNull();
  });

  it("builds a safe script tag", () => {
    const tag = buildWidgetSnippet("https://crm.lglright.com/", {
      phone: "+91 90745 11603",
      text: 'Say "hi" <now>',
      label: "Chat with us",
      position: "left",
      color: "#123456",
    });
    expect(tag).toBe(
      '<script src="https://crm.lglright.com/chat-widget.js" data-phone="919074511603" data-text="Say &quot;hi&quot; &lt;now&gt;" data-label="Chat with us" data-position="left" data-color="#123456" async></script>',
    );
    expect(buildWidgetSnippet("https://x", { phone: "1", color: "red" })).toBeNull();
    expect(buildWidgetSnippet("https://x", { phone: "919074511603", color: "red" })).toBe(
      '<script src="https://x/chat-widget.js" data-phone="919074511603" async></script>',
    );
  });
});
