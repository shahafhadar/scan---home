import { describe, expect, it } from "vitest";
import { ago, isOnline } from "./deviceStatus";

const now = Date.parse("2026-11-17T10:00:00Z");

describe("isOnline", () => {
  it("is online within three minutes of the last word", () => {
    expect(isOnline("2026-11-17T09:58:00Z", now)).toBe(true);
    expect(isOnline("2026-11-17T09:56:00Z", now)).toBe(false);
    expect(isOnline(null, now)).toBe(false);
  });
});

describe("ago", () => {
  it("says it the way people do", () => {
    expect(ago(null, now)).toBe("אף פעם");
    expect(ago("2026-11-17T09:59:50Z", now)).toBe("עכשיו");
    expect(ago("2026-11-17T09:45:00Z", now)).toBe("לפני 15 דק׳");
    expect(ago("2026-11-17T07:00:00Z", now)).toBe("לפני 3 שע׳");
  });
});
