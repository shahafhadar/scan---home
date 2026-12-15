import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HouseholdPlan } from "./plan";
import { askOwnerMessage, canOffer, MOMENTS, noteDismissed, noteShown, type Moment } from "./upgrade";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-15T09:00:00Z");

const FREE = { sms_per_month: 3, devices: 1, lists: 1, members: 3, history_days: 30 };
const PLUS = { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null };
const plan: HouseholdPlan = {
  household_id: "h1",
  tier: "free",
  ends_at: null,
  role: "owner",
  can_upgrade: true,
  trial: { available: true, active: false, days: 14 },
  limits: FREE,
  plus: PLUS,
  usage: { sms_per_month: 3, devices: 1, lists: 1, members: 3 },
};

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("what each moment says", () => {
  it("takes its numbers from the plan, not from the screen", () => {
    expect(MOMENTS.sms.title(plan)).toBe("נגמרו 3 השליחות של החודש");
    // A changed number in plan_limits changes the words.
    expect(MOMENTS.sms.title({ ...plan, limits: { ...FREE, sms_per_month: 5 } })).toBe("נגמרו 5 השליחות של החודש");
    expect(MOMENTS.sms.title({ ...plan, limits: { ...FREE, sms_per_month: 1 } })).toBe("נגמרה השליחה של החודש");
    expect(MOMENTS.sms.title({ ...plan, limits: { ...FREE, sms_per_month: null } })).toBe("נגמרו השליחות");
  });

  it("the line under the title names no number: the list under it has them", () => {
    for (const moment of Object.keys(MOMENTS) as Moment[]) {
      expect(MOMENTS[moment].pitch).not.toMatch(/\d/);
      expect(MOMENTS[moment].pitch.length).toBeGreaterThan(10);
    }
  });

  it("each moment is about one limit, so the offer can lead with it and not repeat it", () => {
    const keys = (Object.keys(MOMENTS) as Moment[]).map((m) => MOMENTS[m].key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("the note a member can pass to the owner", () => {
  it("says what they wanted, that it is free for the days it is, and where the owner starts it", () => {
    const text = askOwnerMessage("device", plan, "https://scan-home.example");
    expect(text).toContain("רציתי להוסיף סורק");
    expect(text).toContain("14 יום בחינם");
    expect(text).toContain("בלי כרטיס אשראי");
    expect(text.endsWith("https://scan-home.example/plan")).toBe(true);
  });

  it("names no number of the free plan, which can change", () => {
    for (const moment of Object.keys(MOMENTS) as Moment[]) {
      expect(askOwnerMessage(moment, plan, "x").replace("14 יום", "")).not.toMatch(/\d/);
    }
  });
});

describe("when to offer", () => {
  it("the first time, always", () => {
    expect(canOffer("h1", "sms", NOW)).toBe(true);
  });

  it("a moment that was turned down is left alone for a week, then asked again", () => {
    noteShown("h1", NOW);
    noteDismissed("h1", "sms", NOW);
    expect(canOffer("h1", "sms", NOW + 2 * DAY)).toBe(false);
    expect(canOffer("h1", "sms", NOW + 6 * DAY)).toBe(false);
    expect(canOffer("h1", "sms", NOW + 7 * DAY + 1)).toBe(true);
  });

  it("anything at all is offered once a day at most", () => {
    noteShown("h1", NOW);
    expect(canOffer("h1", "device", NOW + DAY / 2)).toBe(false);
    expect(canOffer("h1", "device", NOW + DAY + 1)).toBe(true);
  });

  it("a household's quiet is its own", () => {
    noteShown("h1", NOW);
    noteDismissed("h1", "sms", NOW);
    expect(canOffer("h2", "sms", NOW + 1000)).toBe(true);
  });

  it("turning one moment down does not silence the others for the week", () => {
    noteShown("h1", NOW);
    noteDismissed("h1", "sms", NOW);
    expect(canOffer("h1", "list", NOW + 2 * DAY)).toBe(true);
  });

  it("remembers what it can when the device will not keep it", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
    noteShown("h-private", NOW);
    noteDismissed("h-private", "sms", NOW);
    expect(canOffer("h-private", "sms", NOW + DAY)).toBe(false);
  });
});
