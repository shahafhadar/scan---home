import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { shortDate, type HouseholdPlan } from "@/lib/plan";
import { PlanView } from "./PlanView";

afterEach(() => cleanup());

const FREE = { sms_per_month: 3, devices: 1, lists: 1, members: 3, history_days: 30 };
const PLUS = { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null };

const plan = (over: Partial<HouseholdPlan> = {}): HouseholdPlan => ({
  household_id: "h1",
  tier: "free",
  ends_at: null,
  limits: FREE,
  plus: PLUS,
  usage: { sms_per_month: 1, devices: 1, lists: 1, members: 2 },
  ...over,
});

describe("PlanView", () => {
  it("a free household sees its use of each limit", () => {
    render(<PlanView plan={plan()} />);
    expect(screen.getByText("חינמי")).toBeTruthy();
    expect(screen.getByText("1 מתוך 3")).toBeTruthy(); // texts
    expect(screen.getAllByText("1 מתוך 1")).toHaveLength(2); // scanners and lists: full
    expect(screen.getByText("2 מתוך 3")).toBeTruthy(); // people
  });

  it("marks a limit that is reached", () => {
    render(<PlanView plan={plan()} />);
    for (const full of screen.getAllByText("1 מתוך 1")) expect(full.className).toContain("text-danger");
    expect(screen.getByText("2 מתוך 3").className).not.toContain("text-danger");
  });

  it("a free household sees what Plus adds, and that it cannot be bought yet", () => {
    render(<PlanView plan={plan()} />);
    expect(screen.getByText("מה יש ב־Plus")).toBeTruthy();
    expect(screen.getByText("30 שליחות של הרשימה ב־SMS בחודש")).toBeTruthy();
    expect(screen.getByText("עד 5 סורקים בבית")).toBeTruthy();
    expect(screen.getByText("בלי הגבלה על מספר האנשים בבית")).toBeTruthy();
    expect(screen.getByText("עד 10 רשימות, וכל סורק ממלא רשימה אחרת")).toBeTruthy();
    expect(screen.getByText(/כל היסטוריית הסריקות, ותובנות/)).toBeTruthy();
    expect(screen.getByText(/עדיין אי אפשר לקנות/)).toBeTruthy();
  });

  it("a Plus household sees until when, no limit where there is none, and no sales pitch", () => {
    const endsAt = "2027-01-14T10:00:00Z";
    render(<PlanView plan={plan({ tier: "plus", ends_at: endsAt, limits: PLUS, usage: { sms_per_month: 4, devices: 2, lists: 1, members: 6 } })} />);
    expect(screen.getByText("Plus")).toBeTruthy();
    expect(screen.getByText(new RegExp(`עד ${shortDate(endsAt).replace(/\./g, "\\.")}`))).toBeTruthy();
    expect(screen.getByText("6 · בלי הגבלה")).toBeTruthy();
    expect(screen.getByText("2 מתוך 5")).toBeTruthy();
    expect(screen.queryByText("מה יש ב־Plus")).toBeNull();
  });

  it("someone with no household has nothing to see", () => {
    render(<PlanView plan={null} />);
    expect(screen.getByText("אין משק בית להציג.")).toBeTruthy();
  });
});
