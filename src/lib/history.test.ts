import { describe, expect, it } from "vitest";
import { agoLabel, byDay, dayLabel, dayOf, daysSince, everyLabel, type HistoryScan } from "./history";

// 2026-12-15, 01:30 in Israel (UTC+2): still the 14th in UTC.
const now = new Date("2026-12-14T23:30:00Z");

const scan = (scan_id: string, scanned_at: string): HistoryScan => ({
  scan_id,
  scanned_at,
  barcode: "1",
  quantity: 1,
  name: "חלב",
  identified: true,
  list_name: "רשימת קניות",
  device_name: null,
});

describe("history helpers", () => {
  it("days are Israel days", () => {
    expect(dayOf(now)).toBe("2026-12-15");
    expect(daysSince("2026-12-15", now)).toBe(0);
    expect(daysSince("2026-12-08", now)).toBe(7);
  });

  it("names today and yesterday, and dates the rest", () => {
    expect(dayLabel("2026-12-15", now)).toBe("היום");
    expect(dayLabel("2026-12-14", now)).toBe("אתמול");
    expect(dayLabel("2026-12-10", now)).toMatch(/10/);
    expect(agoLabel("2026-12-12", now)).toBe("לפני 3 ימים");
  });

  it("how often", () => {
    expect(everyLabel(1)).toBe("כל יום");
    expect(everyLabel(7)).toBe("כל 7 ימים");
    expect(everyLabel(3.5)).toBe("כל 3.5 ימים");
  });

  it("groups scans by Israel day, across UTC midnight", () => {
    const groups = byDay([
      scan("a", "2026-12-14T23:10:00Z"), // 01:10 on the 15th in Israel
      scan("b", "2026-12-14T21:50:00Z"), // 23:50 on the 14th
      scan("c", "2026-12-14T08:00:00Z"),
    ]);
    expect(groups.map((g) => [g.day, g.scans.map((s) => s.scan_id)])).toEqual([
      ["2026-12-15", ["a"]],
      ["2026-12-14", ["b", "c"]],
    ]);
  });
});
