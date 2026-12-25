import { describe, expect, it } from "vitest";

import { arrangeApps, sameLayout } from "./layout";

const apps = [{ href: "/inbox" }, { href: "/tasks" }, { href: "/invoices" }];
const standard = ["/inbox", "/tasks", "/invoices"];

describe("arrangeApps", () => {
  it("gives the standard order when nothing is saved", () => {
    expect(arrangeApps(apps, null)).toEqual(standard);
  });

  it("follows the saved order and adds unmentioned apps at the end", () => {
    expect(arrangeApps(apps, ["/invoices", "/inbox"])).toEqual(["/invoices", "/inbox", "/tasks"]);
  });

  it("ignores hidden apps, repeats and bad values", () => {
    expect(arrangeApps(apps, ["/school", "/tasks", "/tasks", 7])).toEqual(["/tasks", "/inbox", "/invoices"]);
    expect(arrangeApps(apps, "x")).toEqual(standard);
  });

  it("reads a layout saved with headings", () => {
    const old = { sales: ["/tasks"], daily: ["/invoices"] };
    expect(arrangeApps(apps, old)).toEqual(["/invoices", "/tasks", "/inbox"]);
  });
});

describe("sameLayout", () => {
  it("compares the order", () => {
    expect(sameLayout(standard, [...standard])).toBe(true);
    expect(sameLayout(standard, [...standard].reverse())).toBe(false);
  });
});
