import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECENT, STALE, fakeAccessToken } from "@/test/fakeSession";

let user: { id: string } | null;
let token: string | null;
const rpc = vi.fn();
const signOut = vi.fn();

vi.mock("@/server/securityLog", () => ({ recordSecurityEvent: async () => {} }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: {
      getUser: async () => ({ data: { user } }),
      getSession: async () => ({ data: { session: token ? { access_token: token } : null } }),
      signOut: async (opts: unknown) => {
        signOut(opts);
        return { error: null };
      },
    },
    rpc: async (name: string) => {
      rpc(name);
      return { error: null };
    },
  }),
}));
const { POST } = await import("./route");

beforeEach(() => {
  rpc.mockReset();
  signOut.mockReset();
  user = { id: "u1" };
  token = fakeAccessToken("u1", RECENT);
});

describe("POST /api/account/delete", () => {
  it("closes the account when this session signed in recently", async () => {
    const response = await POST();
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("delete_my_account");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("turns away a signed-out visitor", async () => {
    user = null;
    expect((await POST()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("requires this session to have signed in recently, and does not delete without it", async () => {
    token = fakeAccessToken("u1", STALE);
    const response = await POST();
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe("reauth_required");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not take freshness from a token issued to someone else", async () => {
    token = fakeAccessToken("someone-else", RECENT);
    expect((await POST()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses when the session carries no sign-in time at all", async () => {
    token = null;
    expect((await POST()).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
});
