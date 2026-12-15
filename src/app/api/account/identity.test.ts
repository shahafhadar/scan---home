import { beforeEach, describe, expect, it, vi } from "vitest";
import { RECENT, STALE, fakeAccessToken } from "@/test/fakeSession";

let user: { id: string; email?: string } | null;
let token: string | null;
let updateError: { status?: number; code?: string; message: string } | null;
const updateUser = vi.fn();
const events = vi.fn();

vi.mock("@/server/securityLog", () => ({ recordSecurityEvent: async (name: string) => events(name) }));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: {
      getUser: async () => ({ data: { user } }),
      getSession: async () => ({ data: { session: token ? { access_token: token } : null } }),
      updateUser: async (...args: unknown[]) => {
        updateUser(...args);
        return { error: updateError };
      },
    },
  }),
}));
const email = await import("./email/route");
const phone = await import("./phone/route");

const post = (route: { POST: (r: Request) => Promise<Response> }, body: unknown) =>
  route.POST(new Request("https://app.test/api/account/x", { method: "POST", body: JSON.stringify(body) }));
const read = async (response: Response) => ({ status: response.status, body: await response.json() });

beforeEach(() => {
  updateUser.mockReset();
  events.mockReset();
  user = { id: "u1", email: "old@example.test" };
  token = fakeAccessToken("u1", RECENT);
  updateError = null;
});

describe("POST /api/account/email", () => {
  it("asks Supabase to confirm the new address, with the link back to this site", async () => {
    expect(await read(await post(email, { email: " New@Example.test " }))).toEqual({
      status: 200,
      body: { ok: true, confirm_both: true },
    });
    expect(updateUser).toHaveBeenCalledWith(
      { email: "new@example.test" },
      { emailRedirectTo: "https://app.test/auth/callback" },
    );
  });

  it("requires a recent sign-in in this session", async () => {
    token = fakeAccessToken("u1", STALE);
    expect(await read(await post(email, { email: "new@example.test" }))).toEqual({
      status: 401,
      body: { error: "reauth_required" },
    });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("refuses a signed-out visitor, a malformed address and the same address", async () => {
    user = null;
    expect((await post(email, { email: "new@example.test" })).status).toBe(401);
    user = { id: "u1", email: "old@example.test" };
    expect((await read(await post(email, { email: "not-an-email" }))).body.error).toBe("invalid_email");
    expect((await read(await post(email, { email: "OLD@example.test" }))).body.error).toBe("same_email");
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("answers the same when the address belongs to another account (no enumeration)", async () => {
    updateError = { status: 422, code: "email_exists", message: "A user with this email address has already been registered" };
    expect(await read(await post(email, { email: "taken@example.test" }))).toEqual({
      status: 200,
      body: { ok: true, confirm_both: true },
    });
    expect(events).toHaveBeenCalledWith("identity_change_conflict");
  });

  it("passes on Supabase's rate limit", async () => {
    updateError = { status: 429, message: "rate limited" };
    expect((await post(email, { email: "new@example.test" })).status).toBe(429);
  });
});

describe("POST /api/account/phone", () => {
  it("sends a code to the new number in canonical form", async () => {
    expect(await read(await post(phone, { phone: "050-123-4567" }))).toEqual({
      status: 200,
      body: { ok: true, phone: "+972501234567" },
    });
    expect(updateUser).toHaveBeenCalledWith({ phone: "+972501234567" });
  });

  it("requires a recent sign-in in this session", async () => {
    token = fakeAccessToken("u1", STALE);
    expect((await post(phone, { phone: "050-123-4567" })).status).toBe(401);
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("refuses a number that is not an Israeli mobile", async () => {
    expect((await read(await post(phone, { phone: "+1 202 555 0100" }))).body.error).toBe("invalid_phone");
    expect((await read(await post(phone, {}))).body.error).toBe("invalid_phone");
  });

  it("answers the same when the number belongs to another account", async () => {
    updateError = { status: 422, code: "phone_exists", message: "Phone number already registered" };
    expect((await read(await post(phone, { phone: "050-123-4567" }))).status).toBe(200);
  });
});
