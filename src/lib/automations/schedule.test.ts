import { describe, expect, it } from "vitest";

import { dueDate } from "./schedule";

// 2026-12-25 is a Friday. 03:30 UTC is 09:00 in India.
const at = (utc: string) => new Date(`2026-12-25T${utc}:00Z`);
const config = { time: "09:00", tag_id: "tag" };

describe("dueDate", () => {
  it("is due from the chosen India time for one hour", () => {
    expect(dueDate(config, at("03:29"), null)).toBeNull();
    expect(dueDate(config, at("03:30"), null)).toBe("2026-12-25");
    expect(dueDate(config, at("04:30"), null)).toBe("2026-12-25");
    expect(dueDate(config, at("04:31"), null)).toBeNull();
  });

  it("runs once a day", () => {
    expect(dueDate(config, at("03:35"), "2026-12-25")).toBeNull();
    expect(dueDate(config, at("03:35"), "2026-12-24")).toBe("2026-12-25");
  });

  it("keeps to the chosen weekdays", () => {
    expect(dueDate({ ...config, days: [1, 2] }, at("03:35"), null)).toBeNull();
    expect(dueDate({ ...config, days: [5] }, at("03:35"), null)).toBe("2026-12-25");
  });

  it("uses the India date just after midnight there", () => {
    // 18:35 UTC on the 25th is 00:05 on the 26th in India.
    expect(dueDate({ ...config, time: "00:00" }, at("18:35"), null)).toBe("2026-12-26");
  });

  it("never runs without a time and a tag, such as settings saved before", () => {
    expect(dueDate({ tag_id: "tag" }, at("03:35"), null)).toBeNull();
    expect(dueDate({ time: "09:00" }, at("03:35"), null)).toBeNull();
    expect(dueDate({ time: "0 9 * * *", tag_id: "tag" }, at("03:35"), null)).toBeNull();
  });
});
