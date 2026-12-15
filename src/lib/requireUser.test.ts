import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.fn((to: string) => {
  throw new Error(`redirect:${to}`);
});
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));

let user: { id: string } | null;
let profile: { data: { status: string } | null; error: { message: string } | null };
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => profile }) }) }),
  }),
}));
const { requireUser } = await import("./requireUser");

beforeEach(() => {
  redirect.mockClear();
  user = { id: "u1" };
  profile = { data: { status: "active" }, error: null };
});

describe("requireUser", () => {
  it("lets an active account in", async () => {
    expect(await requireUser()).toEqual({ id: "u1" });
  });

  it("sends a signed-out visitor to sign in, and back where they were going", async () => {
    user = null;
    await expect(requireUser("/pair/ABCD")).rejects.toThrow("redirect:/login?next=%2Fpair%2FABCD");
    await expect(requireUser()).rejects.toThrow("redirect:/login");
  });

  it("turns away a suspended or deleted account", async () => {
    profile = { data: { status: "suspended" }, error: null };
    await expect(requireUser()).rejects.toThrow("redirect:/no-access");
  });

  it("turns away an account with no profile row (not an active account)", async () => {
    profile = { data: null, error: null };
    await expect(requireUser()).rejects.toThrow("redirect:/no-access");
  });

  it("does not lock anyone out over a read error (the database still gates the data)", async () => {
    profile = { data: null, error: { message: "timeout" } };
    expect(await requireUser()).toEqual({ id: "u1" });
  });
});
