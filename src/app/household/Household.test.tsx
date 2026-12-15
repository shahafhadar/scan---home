import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }) }));
const { offer } = vi.hoisted(() => ({
  offer: vi.fn<(moment: string, options?: { onUpgraded?: () => void; force?: boolean }) => Promise<boolean>>(async () => true),
}));
vi.mock("@/components/UpgradeSheet", () => ({ useUpgrade: () => ({ offer }) }));

const members = [
  { user_id: "me", email: "me@example.test", role: "owner" },
  { user_id: "other", email: "other@example.test", role: "member" },
];
const rpc = vi.fn();
let inviteError: { message: string } | null = null;
let roleError: { message: string } | null = null;
const table = (rows: unknown[]) => {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is"]) chain[m] = () => chain;
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
  return chain;
};
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    rpc: (name: string, args?: unknown) => {
      rpc(name, args);
      if (name === "list_household_members") return Promise.resolve({ data: members, error: null });
      if (name === "create_household_invite")
        return Promise.resolve(inviteError ? { data: null, error: inviteError } : { data: "tok", error: null });
      if (name === "set_member_role" && roleError) return Promise.resolve({ data: null, error: roleError });
      return Promise.resolve({ data: "ok", error: null });
    },
    from: () => table([]),
  }),
}));
const { Household } = await import("./Household");

beforeEach(() => {
  rpc.mockReset();
  inviteError = null;
  roleError = null;
});

/** A plan as my_plan() returns it: `members` places, `taken` of them used. */
const planWith = (members: number | null, taken: number, household = "h1") => ({
  household_id: household,
  tier: members === null ? ("plus" as const) : ("free" as const),
  ends_at: null,
  role: "owner" as const,
  can_upgrade: true,
  trial: { available: members !== null, active: false, days: 14 },
  limits: { sms_per_month: 3, devices: 1, lists: 1, members, history_days: 30 },
  plus: { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null },
  usage: { sms_per_month: 0, devices: 0, lists: 1, members: taken },
});

const inviteSomeone = async () => {
  fireEvent.change(await screen.findByLabelText("המייל של מי שמזמינים"), { target: { value: "new@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "הזמנה" }));
};
beforeEach(() => offer.mockClear());
afterEach(() => cleanup());

describe("Household", () => {
  it("lists members and shows owner-only controls for others, not for myself", async () => {
    render(<Household householdId="h1" myRole="owner" myUserId="me" />);
    expect(await screen.findByText("me@example.test (אתם)")).toBeTruthy();
    expect(await screen.findByText("other@example.test")).toBeTruthy();
    expect(screen.getByText("הסרה")).toBeTruthy(); // only for "other"
  });

  it("hides owner controls for a non-owner", async () => {
    render(<Household householdId="h1" myRole="member" myUserId="me" />);
    await waitFor(() => expect(screen.queryByText("הזמנת אדם")).toBeNull());
    expect(screen.queryByText("הסרה")).toBeNull();
  });

  it("has nothing to manage without a household", () => {
    render(<Household householdId={null} myRole={null} myUserId="me" />);
    expect(screen.getByText("אין משק בית לנהל.")).toBeTruthy();
  });

  it("removes someone only on the second tap", async () => {
    render(<Household householdId="h1" myRole="owner" myUserId="me" />);
    fireEvent.click(await screen.findByText("הסרה"));
    expect(rpc).not.toHaveBeenCalledWith("remove_household_member", expect.anything());
    fireEvent.click(screen.getByText("לאשר הסרה?"));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("remove_household_member", { p_household_id: "h1", p_user_id: "other" }),
    );
  });

  it("leaves only on the second tap", async () => {
    render(<Household householdId="h1" myRole="member" myUserId="me" />);
    fireEvent.click(screen.getByText("עזיבת משק הבית"));
    expect(rpc).not.toHaveBeenCalledWith("leave_household", expect.anything());
    fireEvent.click(screen.getByText(/לאשר עזיבה/));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("leave_household", { p_household_id: "h1" }));
  });

  describe("the household's places", () => {
    it("shows how many are taken on a plan with a limit", async () => {
      render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 2)} />);
      expect(await screen.findByText(/2 מתוך 3 מקומות בבית תפוסים/)).toBeTruthy();
    });

    it("shows no count on a plan without one, or for another household's plan", async () => {
      const { rerender } = render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(null, 5)} />);
      await screen.findByText("הזמנת אדם");
      expect(screen.queryByText(/מקומות בבית/)).toBeNull();
      rerender(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 1, "h2")} />);
      expect(screen.queryByText(/מקומות בבית/)).toBeNull();
    });

    it("says the household is full and points to Plus", async () => {
      inviteError = { message: "plan_limit" };
      render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 3)} />);
      await inviteSomeone();
      expect(await screen.findByText(/יש מקום ל־3 אנשים/)).toBeTruthy();
      expect(screen.getByRole("link", { name: /Plus/ }).getAttribute("href")).toBe("/plan");
    });

    it("offers Plus when the household is full, and invites once it is on", async () => {
      inviteError = { message: "plan_limit" };
      render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 3)} />);
      await inviteSomeone();
      await waitFor(() => expect(offer).toHaveBeenCalledWith("member", { onUpgraded: expect.any(Function) }));

      // Plus started: the person who was refused is invited, with what was typed.
      inviteError = null;
      rpc.mockClear();
      offer.mock.calls[0]![1]!.onUpgraded!();
      await waitFor(() =>
        expect(rpc).toHaveBeenCalledWith("create_household_invite", { p_household_id: "h1", p_email: "new@example.test", p_role: "member" }),
      );
    });

    it("a full household can ask what Plus is before it is refused anything; one with room cannot", async () => {
      const { unmount } = render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 3)} />);
      fireEvent.click(await screen.findByRole("button", { name: /רוצים עוד/ }));
      expect(offer).toHaveBeenCalledWith("member", { force: true, onUpgraded: expect.any(Function) });
      unmount();
      render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 1)} />);
      await screen.findByText(/1 מתוך 3 מקומות/);
      expect(screen.queryByRole("button", { name: /רוצים עוד/ })).toBeNull();
    });

    it("any other refusal is not an offer", async () => {
      inviteError = { message: "boom" };
      render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 1)} />);
      await inviteSomeone();
      await screen.findByText("ההזמנה נכשלה");
      expect(offer).not.toHaveBeenCalled();
    });

    it("the Plus link goes with the full-household message, not with what fails next", async () => {
      inviteError = { message: "plan_limit" };
      roleError = { message: "boom" };
      render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 3)} />);
      await inviteSomeone();
      expect(await screen.findByRole("link", { name: /Plus/ })).toBeTruthy();
      fireEvent.change(await screen.findByDisplayValue("חבר"), { target: { value: "viewer" } });
      expect(await screen.findByText("שינוי התפקיד נכשל")).toBeTruthy();
      expect(screen.queryByRole("link", { name: /Plus/ })).toBeNull();
    });

    it("any other failure is just a failure", async () => {
      inviteError = { message: "boom" };
      render(<Household householdId="h1" myRole="owner" myUserId="me" plan={planWith(3, 1)} />);
      await inviteSomeone();
      expect(await screen.findByText("ההזמנה נכשלה")).toBeTruthy();
      expect(screen.queryByRole("link", { name: /Plus/ })).toBeNull();
    });
  });
});
