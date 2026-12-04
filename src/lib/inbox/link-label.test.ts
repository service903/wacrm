import { describe, expect, it } from "vitest";

import { linkLabel } from "./link-label";

describe("linkLabel", () => {
  it("shows a stored file link as its file name", () => {
    expect(
      linkLabel(
        "https://crm.lglright.com/api/files/account-a4ab130c-0504-44b7-ae79-5f85c4dc5ccc/inbound/4861547747450451-IMG_2797.jpg",
      ),
    ).toBe("IMG_2797.jpg");
    expect(linkLabel("https://crm.lglright.com/api/files/account-a/forms/my%20cv.pdf")).toBe("my cv.pdf");
  });

  it("shortens long links and leaves short ones alone", () => {
    expect(linkLabel("https://example.com/path?q=1")).toBe("https://example.com/path?q=1");
    expect(linkLabel("www.example.com")).toBe("www.example.com");
    const long = "https://www.example.com/a/very/long/path/that/goes/on/and/on?with=params";
    expect(linkLabel(long)).toBe("example.com/a/very/long/path/that/goes/on/and…");
  });
});
