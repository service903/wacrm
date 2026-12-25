import { describe, expect, it } from "vitest";

import { arrangeApps, moveApp, sameLayout } from "./layout";

const apps = [
  { href: "/inbox", group: "daily" },
  { href: "/tasks", group: "daily" },
  { href: "/invoices", group: "sales" },
] as const;

const standard = arrangeApps(apps, null);

describe("arrangeApps", () => {
  it("gives the standard order when nothing is saved", () => {
    expect(standard).toEqual({ daily: ["/inbox", "/tasks"], sales: ["/invoices"], marketing: [], more: [] });
  });

  it("follows the saved order and adds unmentioned apps to their group", () => {
    const layout = arrangeApps(apps, { daily: ["/invoices", "/inbox"] });
    expect(layout.daily).toEqual(["/invoices", "/inbox", "/tasks"]);
    expect(layout.sales).toEqual([]);
  });

  it("ignores hidden apps, repeats and bad values", () => {
    const layout = arrangeApps(apps, { daily: ["/school", "/tasks", "/tasks", 7], sales: "x" });
    expect(layout.daily).toEqual(["/tasks", "/inbox"]);
    expect(layout.sales).toEqual(["/invoices"]);
  });
});

describe("moveApp", () => {
  it("reorders inside a group, both ways", () => {
    expect(moveApp(standard, "/tasks", "/inbox").daily).toEqual(["/tasks", "/inbox"]);
  });

  it("moves into another group, before an app or at the end", () => {
    expect(moveApp(standard, "/inbox", "/invoices").sales).toEqual(["/inbox", "/invoices"]);
    expect(moveApp(standard, "/inbox", "marketing").marketing).toEqual(["/inbox"]);
  });

  it("changes nothing for an unknown app", () => {
    expect(sameLayout(moveApp(standard, "/nope", "/inbox"), standard)).toBe(true);
  });
});
