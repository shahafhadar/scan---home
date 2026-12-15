import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shortDate, type HouseholdPlan } from "@/lib/plan";

const refresh = vi.fn();
const rpc = vi.fn();
let startError: { message: string } | null = null;
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    rpc: (name: string, args?: unknown) => {
      rpc(name, args);
      return Promise.resolve({ data: startError ? null : { ok: true }, error: startError });
    },
  }),
}));
const { PlanView } = await import("./PlanView");

beforeEach(() => {
  refresh.mockClear();
  rpc.mockClear();
  startError = null;
});

afterEach(() => cleanup());

const FREE = { sms_per_month: 3, devices: 1, lists: 1, members: 3, history_days: 30 };
const PLUS = { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null };

const plan = (over: Partial<HouseholdPlan> = {}): HouseholdPlan => ({
  household_id: "h1",
  tier: "free",
  ends_at: null,
  role: "owner",
  can_upgrade: true,
  trial: { available: true, active: false, days: 14 },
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

  it("a free household sees what Plus adds", () => {
    render(<PlanView plan={plan()} />);
    expect(screen.getByText("מה יש ב־Plus")).toBeTruthy();
    expect(screen.getByText("30 שליחות של הרשימה ב־SMS בחודש")).toBeTruthy();
    expect(screen.getByText("עד 5 סורקים בבית")).toBeTruthy();
    expect(screen.getByText("בלי הגבלה על מספר האנשים בבית")).toBeTruthy();
    expect(screen.getByText("עד 10 רשימות, וכל סורק ממלא רשימה אחרת")).toBeTruthy();
    expect(screen.getByText(/כל היסטוריית הסריקות, ותובנות/)).toBeTruthy();
  });

  describe("the free trial", () => {
    it("an owner can start it from here, and the page reads the plan again", async () => {
      render(<PlanView plan={plan()} />);
      expect(screen.queryByText(/עדיין אי אפשר לקנות/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      expect(rpc).toHaveBeenCalledWith("start_plus_trial", { p_moment: null });
    });

    it("if it was already started or used, the page just reads again", async () => {
      startError = { message: "trial_used" };
      render(<PlanView plan={plan()} />);
      fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("any other failure says so, and does not pretend", async () => {
      startError = { message: "network" };
      render(<PlanView plan={plan()} />);
      fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
      expect((await screen.findByRole("alert")).textContent).toContain("נסו שוב");
      expect(refresh).not.toHaveBeenCalled();
    });

    it("a member is told the owner can, with no button", () => {
      render(<PlanView plan={plan({ role: "member", can_upgrade: false })} />);
      expect(screen.getByText(/בעל הבית יכול להפעיל ניסיון חינם של 14 יום/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /נסו Plus/ })).toBeNull();
    });

    it("once it is used, says so and that Plus cannot be bought yet", () => {
      render(<PlanView plan={plan({ trial: { available: false, active: false, days: 14 } })} />);
      expect(screen.getByText(/הניסיון החינם של הבית כבר נוצל/)).toBeTruthy();
      expect(screen.getByText(/עדיין אי אפשר לקנות/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /נסו Plus/ })).toBeNull();
    });

    it("while it runs: until when, that it is a trial, and that what was made stays", () => {
      const endsAt = "2026-12-29T10:00:00Z";
      render(<PlanView plan={plan({ tier: "plus", ends_at: endsAt, limits: PLUS, trial: { available: false, active: true, days: 14 } })} />);
      expect(screen.getByText(new RegExp(`ניסיון חינם עד ${shortDate(endsAt).replace(/\./g, "\\.")}`))).toBeTruthy();
      expect(screen.getByText(/אחרי הניסיון הבית חוזר לחינמי, ומה שיצרתם נשאר/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /נסו Plus/ })).toBeNull();
    });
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
