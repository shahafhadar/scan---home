import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HouseholdPlan } from "@/lib/plan";

let reply: { data: unknown; error: null } | Error;
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ rpc: () => (reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)) }),
}));
const { TrialBanner } = await import("./TrialBanner");

const DAY = 86_400_000;
const trial = (endsInDays: number, active = true): HouseholdPlan => ({
  household_id: "h1",
  tier: "plus",
  // Midday, so the Israel day is the same wherever the tests run.
  ends_at: new Date(Date.now() + endsInDays * DAY).toISOString(),
  role: "owner",
  can_upgrade: true,
  trial: { available: false, active, days: 14 },
  limits: { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null },
  plus: { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null },
  usage: { sms_per_month: 0, devices: 1, lists: 1, members: 1 },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-15T10:00:00Z") });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TrialBanner", () => {
  it("in the last days, says when it ends and what happens", async () => {
    reply = { data: trial(2), error: null };
    render(<TrialBanner />);
    const banner = await screen.findByRole("link");
    expect(banner.textContent).toContain("בעוד 2 ימים");
    expect(banner.textContent).toContain("מה שיצרתם נשאר");
    expect(banner.getAttribute("href")).toBe("/plan");
  });

  it("tomorrow, and today", async () => {
    reply = { data: trial(1), error: null };
    render(<TrialBanner />);
    expect((await screen.findByRole("link")).textContent).toContain("נגמר מחר");
    cleanup();
    reply = { data: trial(0.1), error: null };
    render(<TrialBanner />);
    expect((await screen.findByRole("link")).textContent).toContain("נגמר היום");
  });

  it("says nothing while there is time, for Plus that is not a trial, or for a free household", async () => {
    for (const data of [trial(10), trial(1, false), { ...trial(1), tier: "free", trial: { available: true, active: false, days: 14 } }]) {
      reply = { data, error: null };
      render(<TrialBanner />);
      await waitFor(() => expect(screen.queryByRole("link")).toBeNull());
      cleanup();
    }
  });

  it("a failed read is no banner, not a broken page", async () => {
    reply = new Error("offline");
    render(<TrialBanner />);
    await waitFor(() => expect(screen.queryByRole("link")).toBeNull());
  });
});
