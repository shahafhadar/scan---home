import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/features", () => ({ smsEnabled: true }));
const { SendListButton } = await import("./SendListButton");

/** What /api/list/sms answers this time. */
const reply = (status: number, body: Record<string, unknown>) =>
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(body), { status }));

const send = () => fireEvent.click(screen.getByRole("button", { name: /שלחו לי את הרשימה/ }));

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

  it("too many in a short while is a wait, not a plan", async () => {
    reply(429, { error: "limited" });
    render(<SendListButton />);
    send();
    expect(await screen.findByText(/בשעה האחרונה/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Plus/ })).toBeNull();
  });
});
