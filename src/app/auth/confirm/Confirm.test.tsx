import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }) }));

let current: { id: string } | null;
const setSession = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: { getUser: async () => ({ data: { user: current } }), setSession: (...args: unknown[]) => setSession(...args) },
  }),
}));
const { Confirm } = await import("./Confirm");

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const tokenFor = (sub: string) => `${b64({ alg: "HS256" })}.${b64({ sub })}.sig`;
const arrive = (hash: string) => window.history.replaceState(null, "", `/auth/confirm${hash}`);

beforeEach(() => {
  replace.mockReset();
  refresh.mockReset();
  setSession.mockReset().mockResolvedValue({ error: null });
  current = null;
});
afterEach(() => cleanup());

describe("the last stop of a sign-in link", () => {
  it("signs in from the link's fragment when nobody is signed in, and wipes it from the address bar", async () => {
    arrive(`#access_token=${tokenFor("u-link")}&refresh_token=r1`);
    render(<Confirm />);
    await waitFor(() => expect(setSession).toHaveBeenCalled());
    expect(window.location.hash).toBe("");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  it("never switches accounts silently when someone else is signed in", async () => {
    current = { id: "u-me" };
    arrive(`#access_token=${tokenFor("u-attacker")}&refresh_token=r1`);
    render(<Confirm />);
    expect(await screen.findByText("להישאר בחשבון הנוכחי")).toBeTruthy();
    expect(setSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("להישאר בחשבון הנוכחי"));
    expect(replace).toHaveBeenCalledWith("/");
    expect(setSession).not.toHaveBeenCalled();
  });

  it("goes on without asking when the link is for the same person", async () => {
    current = { id: "u-me" };
    arrive(`#access_token=${tokenFor("u-me")}&refresh_token=r1`);
    render(<Confirm />);
    await waitFor(() => expect(setSession).toHaveBeenCalled());
  });

  it("says an expired link is expired", async () => {
    arrive("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
    render(<Confirm />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?error=expired"));
  });

  it("arriving from the server-side check, goes on if signed in and to login if not", async () => {
    arrive("");
    current = { id: "u-me" };
    render(<Confirm />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    cleanup();
    replace.mockReset();
    current = null;
    render(<Confirm />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?error=link"));
  });
});
