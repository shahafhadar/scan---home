import { describe, expect, it } from "vitest";
import { addedAgo } from "./listTime";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

describe("addedAgo", () => {
  it("says now for the last minute", () => {
    expect(addedAgo(ago(20_000), NOW)).toBe("עכשיו");
  });

  it("counts minutes, then hours, for the first hours", () => {
    expect(addedAgo(ago(4 * MIN), NOW)).toBe("לפני 4 דק׳");
    expect(addedAgo(ago(59 * MIN), NOW)).toBe("לפני 59 דק׳");
    expect(addedAgo(ago(HOUR), NOW)).toBe("לפני שעה");
    expect(addedAgo(ago(3 * HOUR + 10 * MIN), NOW)).toBe("לפני 3 שע׳");
  });

  it("later the same day, today; the day before, yesterday", () => {
    // Noon in Israel on the 15th is 14:00 local (UTC+2): a scan at 00:30 local that day is hours back, on the same day.
    expect(addedAgo("2026-12-14T22:30:00Z", NOW)).toBe("היום");
    expect(addedAgo("2026-12-14T09:00:00Z", NOW)).toBe("אתמול");
  });

  it("counts days for a week, then gives the date", () => {
    expect(addedAgo("2026-12-12T09:00:00Z", NOW)).toBe("לפני 3 ימים");
    expect(addedAgo("2026-12-01T09:00:00Z", NOW)).toMatch(/1\.12|1\/12/);
  });
});
