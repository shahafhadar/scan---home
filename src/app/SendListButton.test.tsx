import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { offer } = vi.hoisted(() => ({ offer: vi.fn<(moment: string, options?: { onUpgraded?: () => void; force?: boolean }) => Promise<boolean>>(async () => true) }));
vi.mock("@/lib/features", () => ({ smsEnabled: true }));
vi.mock("@/components/UpgradeSheet", () => ({ useUpgrade: () => ({ offer }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { SendListButton } = await import("./SendListButton");

/** What /api/list/sms answers this time. */
const reply = (status: number, body: Record<string, unknown>) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));

const send = () => fireEvent.click(screen.getByRole("button", { name: /שלחו לי את הרשימה/ }));

beforeEach(() => offer.mockClear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SendListButton", () => {
  it("says where it went and how many texts the household has left this month", async () => {
    reply(200, { ok: true, to: "050-123-4567", used: 2, limit: 3 });
    render(<SendListButton />);
    send();
    expect(await screen.findByText(/נשארו 1 מתוך 3 החודש/)).toBeTruthy();
    expect(screen.getByText("050-123-4567")).toBeTruthy();
  });

  it("does not count on a plan without a limit", async () => {
    reply(200, { ok: true, to: "050-123-4567", used: 12, limit: null });
    render(<SendListButton />);
    send();
    await screen.findByText("050-123-4567");
    expect(screen.queryByText(/נשארו/)).toBeNull();
  });

  it("when the month's texts are used up, says when they renew and points to Plus", async () => {
    reply(429, { error: "plan_limit", used: 3, limit: 3 });
    render(<SendListButton />);
    send();
    expect(await screen.findByText(/נוצלו כל השליחות של הבית לחודש הזה/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Plus/ }).getAttribute("href")).toBe("/plan");
  });

  it("sends the list on screen", async () => {
    const fetched = reply(200, { ok: true, to: "050-123-4567", used: 1, limit: 3 });
    render(<SendListButton listId="l2" />);
    send();
    await screen.findByText("050-123-4567");
    expect(JSON.parse(fetched.mock.calls[0]![1]!.body as string)).toEqual({ list_id: "l2" });
  });

  it("when the month's texts are used up, offers Plus, and sends once it is on", async () => {
    const fetched = reply(429, { error: "plan_limit", used: 3, limit: 3 });
    render(<SendListButton listId="l2" />);
    send();
    await screen.findByText(/נוצלו כל השליחות/);
    expect(offer).toHaveBeenCalledWith("sms", { onUpgraded: expect.any(Function) });

    // Plus started: the text that was refused goes out, to the same list.
    fetched.mockResolvedValue(new Response(JSON.stringify({ ok: true, to: "050-123-4567", used: 4, limit: 30 }), { status: 200 }));
    offer.mock.calls[0]![1]!.onUpgraded!();
    expect(await screen.findByText("050-123-4567")).toBeTruthy();
    expect(fetched).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetched.mock.calls[1]![1]!.body as string)).toEqual({ list_id: "l2" });
  });

  it("after the last free text, a person can ask what Plus is", async () => {
    reply(200, { ok: true, to: "050-123-4567", used: 3, limit: 3 });
    render(<SendListButton />);
    send();
    fireEvent.click(await screen.findByRole("button", { name: /רוצים עוד/ }));
    expect(offer).toHaveBeenCalledWith("sms", { force: true, onUpgraded: undefined });
  });

  it("does not ask while there are texts left", async () => {
    reply(200, { ok: true, to: "050-123-4567", used: 2, limit: 3 });
    render(<SendListButton />);
    send();
    await screen.findByText(/נשארו 1 מתוך 3/);
    expect(screen.queryByRole("button", { name: /רוצים עוד/ })).toBeNull();
    expect(offer).not.toHaveBeenCalled();
  });

  it("too many in a short while is a wait, not a plan", async () => {
    reply(429, { error: "limited" });
    render(<SendListButton />);
    send();
    expect(await screen.findByText(/בשעה האחרונה/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Plus/ })).toBeNull();
    expect(offer).not.toHaveBeenCalled();
  });
});
