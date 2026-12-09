import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
const refresh = vi.fn();
let pathname = "/devices";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }), usePathname: () => pathname }));

let listener: ((event: string) => void) | null = null;
const unsubscribe = vi.fn();
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: {
      onAuthStateChange: (callback: (event: string) => void) => {
        listener = callback;
        return { data: { subscription: { unsubscribe } } };
      },
    },
  }),
}));
const { SessionWatcher } = await import("./SessionWatcher");

afterEach(() => {
  cleanup();
  replace.mockReset();
  pathname = "/devices";
});

describe("SessionWatcher", () => {
  it("goes to sign-in when the session ends, and comes back here afterwards", () => {
    render(<SessionWatcher />);
    listener?.("SIGNED_OUT");
    expect(replace).toHaveBeenCalledWith("/login?next=%2Fdevices");
  });

  it("ignores a refreshed token or any other event", () => {
    render(<SessionWatcher />);
    listener?.("TOKEN_REFRESHED");
    listener?.("SIGNED_IN");
    expect(replace).not.toHaveBeenCalled();
  });

  it("stops listening when the page goes away", () => {
    const { unmount } = render(<SessionWatcher />);
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
