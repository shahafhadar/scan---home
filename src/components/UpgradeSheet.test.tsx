import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shortDate, type HouseholdPlan } from "@/lib/plan";
import type { Moment } from "@/lib/upgrade";

const rpc = vi.fn();
let plan: HouseholdPlan | null;
let started: { data?: unknown; error?: { message: string } };
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    rpc: (name: string, args?: unknown) => {
      rpc(name, args);
      if (name === "my_plan") return Promise.resolve({ data: plan, error: null });
      if (name === "start_plus_trial") return Promise.resolve({ data: null, error: null, ...started });
      return Promise.resolve({ data: null, error: null });
    },
  }),
}));
const { UpgradeProvider, useUpgrade } = await import("./UpgradeSheet");

const ENDS = "2026-12-29T10:00:00Z";
const FREE = { sms_per_month: 3, devices: 1, lists: 1, members: 3, history_days: 30 };
const PLUS = { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null };
const freePlan = (over: Partial<HouseholdPlan> = {}): HouseholdPlan => ({
  household_id: "h1",
  tier: "free",
  ends_at: null,
  role: "owner",
  can_upgrade: true,
  trial: { available: true, active: false, days: 14 },
  limits: FREE,
  plus: PLUS,
  usage: { sms_per_month: 3, devices: 1, lists: 1, members: 3 },
  ...over,
});

/** A screen that has just been told no, and offers. */
function Blocked({ moment = "sms", onUpgraded, force }: { moment?: Moment; onUpgraded?: () => void; force?: boolean }) {
  const { offer } = useUpgrade();
  const [shown, setShown] = useState("");
  return (
    <>
      <button onClick={async () => setShown(String(await offer(moment, { onUpgraded, force })))}>blocked</button>
      <span data-testid="shown">{shown}</span>
    </>
  );
}

const renderBlocked = (props: Parameters<typeof Blocked>[0] = {}) =>
  render(
    <UpgradeProvider>
      <Blocked {...props} />
    </UpgradeProvider>,
  );
const hitTheLimit = async () => {
  fireEvent.click(screen.getByRole("button", { name: "blocked" }));
  await waitFor(() => expect(screen.getByTestId("shown").textContent).not.toBe(""));
  return screen.getByTestId("shown").textContent;
};
const logged = (action: string) => rpc.mock.calls.filter(([name, args]) => name === "log_upgrade_prompt" && (args as { p_action: string }).p_action === action);

beforeEach(() => {
  rpc.mockClear();
  plan = freePlan();
  started = { data: { ok: true, ends_at: ENDS } };
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the offer of Plus", () => {
  it("a free household that was just refused is offered the trial, in words about what it asked for", async () => {
    renderBlocked({ moment: "device" });
    expect(await hitTheLimit()).toBe("true");
    const dialog = screen.getByRole("dialog", { name: "רוצים סורק נוסף?" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByText("סורק במטבח, סורק במזווה, ועוד אחד בכניסה.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" })).toBeTruthy();
    expect(screen.getByText("בלי כרטיס אשראי")).toBeTruthy();
    expect(screen.getByText("נגמר לבד, בלי חיוב")).toBeTruthy();
    expect(logged("shown")).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith("log_upgrade_prompt", { p_moment: "device", p_action: "shown" });
  });

  describe("what Plus gives, with a tick for each", () => {
    it("lists every benefit, and leads with the one that was asked for, marked", async () => {
      renderBlocked({ moment: "device" });
      await hitTheLimit();
      const perks = screen.getAllByRole("listitem").slice(0, 6);
      expect(perks.map((li) => li.textContent?.replace("מה שחיפשתם", ""))).toEqual([
        "עד 5 סורקים בבית",
        "30 שליחות של הרשימה ב־SMS בחודש",
        "עד 10 רשימות, וכל סורק ממלא רשימה אחרת",
        "בלי הגבלה על מספר האנשים בבית",
        "כל היסטוריית הסריקות, ותובנות: מה נקנה הכי הרבה ומה כנראה עומד להיגמר",
        "כל מי שבבית נהנה, ולא רק מי שהפעיל",
      ]);
      expect(within(perks[0]!).getByText("מה שחיפשתם")).toBeTruthy();
      expect(screen.getAllByText("מה שחיפשתם")).toHaveLength(1);
    });

    it("each moment leads with its own limit", async () => {
      for (const [moment, first] of [
        ["sms", "30 שליחות של הרשימה ב־SMS בחודש"],
        ["list", "עד 10 רשימות, וכל סורק ממלא רשימה אחרת"],
        ["member", "בלי הגבלה על מספר האנשים בבית"],
        ["history", "כל היסטוריית הסריקות"],
      ] as const) {
        window.localStorage.clear();
        renderBlocked({ moment });
        await hitTheLimit();
        expect(screen.getAllByRole("listitem")[0]!.textContent).toContain(first);
        cleanup();
      }
    });

    it("the numbers are the plan's, so a change in plan_limits changes the list", async () => {
      plan = freePlan({ plus: { ...PLUS, devices: 8, sms_per_month: 60 } });
      renderBlocked({ moment: "device" });
      await hitTheLimit();
      expect(screen.getByText("עד 8 סורקים בבית")).toBeTruthy();
      expect(screen.getByText("60 שליחות של הרשימה ב־SMS בחודש")).toBeTruthy();
    });

    it("every tick is decoration: the words carry the meaning", async () => {
      renderBlocked();
      await hitTheLimit();
      const ticks = screen.getByRole("dialog").querySelectorAll("svg.perk-tick");
      expect(ticks.length).toBeGreaterThanOrEqual(8);
      expect([...ticks].every((svg) => svg.getAttribute("aria-hidden") === "true")).toBe(true);
    });

    it("a member sees the same list, and no promise about the owner's trial", async () => {
      plan = freePlan({ role: "member", can_upgrade: false });
      renderBlocked({ moment: "list" });
      await hitTheLimit();
      expect(screen.getByText("עד 10 רשימות, וכל סורק ממלא רשימה אחרת")).toBeTruthy();
      expect(screen.queryByText("בלי כרטיס אשראי")).toBeNull();
    });
  });

  it("opens in the middle of the screen, on a phone too, not docked to the bottom", async () => {
    renderBlocked();
    await hitTheLimit();
    const backdrop = screen.getByRole("dialog").parentElement!;
    expect(backdrop.className).toContain("items-center");
    expect(backdrop.className).not.toContain("items-end");
    expect(screen.getByRole("dialog").className).not.toContain("rounded-t-");
    expect(screen.getByRole("dialog").className).toContain("max-h-");
  });

  it("starts the trial in one tap, says so, and does what the person was trying to do", async () => {
    const onUpgraded = vi.fn();
    renderBlocked({ moment: "sms", onUpgraded });
    await hitTheLimit();
    fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(rpc).toHaveBeenCalledWith("start_plus_trial", { p_moment: "sms" });
    expect(screen.getByRole("status").textContent).toContain(`Plus פעיל עד ${shortDate(ENDS)}`);
    expect(onUpgraded).toHaveBeenCalledTimes(1);
  });

  it("'not now' closes it, is counted, and the same moment is not offered again", async () => {
    renderBlocked();
    await hitTheLimit();
    fireEvent.click(screen.getByRole("button", { name: "לא עכשיו" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(logged("dismissed")).toHaveLength(1);
    expect(await hitTheLimit()).toBe("false");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(logged("shown")).toHaveLength(1);
  });

  it("Escape and a tap outside are 'not now' too", async () => {
    renderBlocked();
    await hitTheLimit();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(logged("dismissed")).toHaveLength(1);

    window.localStorage.clear();
    cleanup();
    renderBlocked();
    await hitTheLimit();
    const backdrop = screen.getByRole("dialog").parentElement!;
    fireEvent.mouseDown(screen.getByRole("dialog"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.mouseDown(backdrop);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("anything at all is offered once a day: after one, another moment waits, unless the person asked", async () => {
    renderBlocked({ moment: "sms" });
    await hitTheLimit();
    fireEvent.click(screen.getByRole("button", { name: "לא עכשיו" }));
    cleanup();
    renderBlocked({ moment: "list" });
    expect(await hitTheLimit()).toBe("false");
    cleanup();
    renderBlocked({ moment: "list", force: true });
    expect(await hitTheLimit()).toBe("true");
    expect(screen.getByRole("dialog", { name: "רוצים עוד רשימה?" })).toBeTruthy();
  });

  it("only one is open at a time", async () => {
    renderBlocked();
    await hitTheLimit();
    fireEvent.click(screen.getByRole("button", { name: "blocked" }));
    await waitFor(() => expect(screen.getAllByRole("dialog")).toHaveLength(1));
    expect(logged("shown")).toHaveLength(1);
  });

  describe("when there is nothing to offer", () => {
    it("a household on Plus, trial included", async () => {
      plan = freePlan({ tier: "plus", ends_at: ENDS, trial: { available: false, active: true, days: 14 } });
      renderBlocked();
      expect(await hitTheLimit()).toBe("false");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(logged("shown")).toHaveLength(0);
    });

    it("a household whose trial is spent: no button that leads nowhere", async () => {
      plan = freePlan({ trial: { available: false, active: false, days: 14 } });
      renderBlocked();
      expect(await hitTheLimit()).toBe("false");
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("someone with no household", async () => {
      plan = null;
      renderBlocked();
      expect(await hitTheLimit()).toBe("false");
    });
  });

  describe("when the trial cannot start", () => {
    it("already on, because someone in the house just started it: that is what was wanted", async () => {
      started = { error: { message: "already_plus" } };
      const onUpgraded = vi.fn();
      renderBlocked({ onUpgraded });
      await hitTheLimit();
      fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
      await waitFor(() => expect(onUpgraded).toHaveBeenCalled());
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("already used: says so, and takes the button away", async () => {
      started = { error: { message: "trial_used" } };
      renderBlocked();
      await hitTheLimit();
      fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
      expect((await screen.findByRole("alert")).textContent).toContain("הניסיון של הבית כבר נוצל");
      expect(screen.queryByRole("button", { name: /נסו Plus/ })).toBeNull();
      expect(screen.getByRole("button", { name: "סגירה" })).toBeTruthy();
    });

    it("anything else: says to try again, and stays", async () => {
      started = { error: { message: "network" } };
      const onUpgraded = vi.fn();
      renderBlocked({ onUpgraded });
      await hitTheLimit();
      fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
      expect((await screen.findByRole("alert")).textContent).toContain("נסו שוב");
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(onUpgraded).not.toHaveBeenCalled();
    });
  });

  describe("someone who is not the owner", () => {
    beforeEach(() => {
      plan = freePlan({ role: "member", can_upgrade: false });
    });

    it("is told who can, and can copy a note for them; no trial button", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      renderBlocked({ moment: "list" });
      await hitTheLimit();
      expect(screen.getByText(/רק בעל הבית יכול להפעיל/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: /נסו Plus/ })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "העתקת הודעה לבעל הבית" }));
      expect(await screen.findByRole("button", { name: "ההודעה הועתקה ✓" })).toBeTruthy();
      expect(writeText).toHaveBeenCalledTimes(1);
      const note = writeText.mock.calls[0]![0] as string;
      expect(note).toContain("רציתי להוסיף רשימה");
      expect(note).toContain("14 יום בחינם");
      expect(note).toMatch(/\/plan$/);
      // Nothing is sent for them, and the trial did not start.
      expect(rpc).not.toHaveBeenCalledWith("start_plus_trial", expect.anything());
    });

    it("with no clipboard, shows the words to copy by hand", async () => {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      renderBlocked({ moment: "device" });
      await hitTheLimit();
      fireEvent.click(screen.getByRole("button", { name: "העתקת הודעה לבעל הבית" }));
      const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
      expect(box.value).toContain("רציתי להוסיף סורק");
    });

    it("turning it down is counted the same", async () => {
      renderBlocked();
      await hitTheLimit();
      fireEvent.click(screen.getByRole("button", { name: "לא עכשיו" }));
      expect(logged("dismissed")).toHaveLength(1);
    });
  });

  describe("for people using a keyboard or a screen reader", () => {
    it("focus goes in, stays in, and comes back; the page behind does not scroll", async () => {
      renderBlocked();
      const opener = screen.getByRole("button", { name: "blocked" });
      opener.focus();
      await hitTheLimit();
      const primary = screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" });
      await waitFor(() => expect(document.activeElement).toBe(primary));
      expect(document.body.style.overflow).toBe("hidden");

      // Tab from the last control goes to the first, and back.
      const close = screen.getByRole("button", { name: "לא עכשיו" });
      close.focus();
      fireEvent.keyDown(close, { key: "Tab" });
      expect(document.activeElement).toBe(primary);
      fireEvent.keyDown(primary, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(close);

      fireEvent.click(close);
      expect(document.body.style.overflow).toBe("");
      expect(document.activeElement).toBe(opener);
    });

    it("the line that says Plus started is announced, and goes away", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        renderBlocked();
        await hitTheLimit();
        fireEvent.click(screen.getByRole("button", { name: "נסו Plus ל־14 יום בחינם" }));
        await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Plus פעיל"));
        await act(async () => {
          vi.advanceTimersByTime(7500);
        });
        expect(screen.getByRole("status").textContent).toBe("");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe("without a provider", () => {
  it("nothing is offered, and nothing breaks", async () => {
    function Alone() {
      const { offer } = useUpgrade();
      return <button onClick={() => void offer("sms").then((r) => (document.title = String(r)))}>alone</button>;
    }
    render(<Alone />);
    fireEvent.click(screen.getByRole("button", { name: "alone" }));
    await waitFor(() => expect(document.title).toBe("false"));
    expect(rpc).not.toHaveBeenCalled();
  });
});
