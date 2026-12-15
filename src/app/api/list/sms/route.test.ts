import { beforeEach, describe, expect, it, vi } from "vitest";

const sendSms = vi.fn();
vi.mock("@/server/sms019", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/sms019")>()),
  sendSms,
}));

type FakeUser = { phone?: string; phone_confirmed_at?: string } | null;
let user: FakeUser;
let items: unknown[];
let lists: unknown[];
let allowance: Record<string, unknown> | null;
let household: string | null;
const reserve = vi.fn();

// Just enough of the Supabase client for this route: a chain that ends in rows.
let listFilters: Record<string, unknown>;
const table = (rows: () => unknown[], filters?: Record<string, unknown>) => {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "is", "limit", "order"]) chain[method] = () => chain;
  chain.eq = (column: string, value: unknown) => {
    if (filters) filters[column] = value;
    return chain;
  };
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null });
  return chain;
};
const refund = vi.fn();
vi.mock("@/server/db", () => ({
  query: (sql: string, params: unknown[]) => {
    refund(sql, params);
    return Promise.resolve([]);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: async () => ({
    auth: { getUser: async () => ({ data: { user: user ? { id: "u1", ...user } : null } }) },
    from: (name: string) => (name === "lists" ? table(() => lists, listFilters) : table(() => items)),
    rpc: async (name: string) => {
      if (name === "my_current_household") return { data: household, error: null };
      reserve(name);
      return allowance === null ? { data: null, error: { message: "boom" } } : { data: allowance, error: null };
    },
  }),
}));
const { POST } = await import("./route");

const call = async (body?: unknown) => {
  const request = new Request("https://app.test/api/list/sms", {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  const response = await POST(request);
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
};

beforeEach(() => {
  sendSms.mockReset().mockResolvedValue("1");
  reserve.mockReset();
  refund.mockReset();
  vi.stubEnv("SMS019_USERNAME", "acme");
  vi.stubEnv("SMS019_TOKEN", "t");
  vi.stubEnv("SMS019_SOURCE", "HomeOne");
  vi.spyOn(console, "error").mockImplementation(() => {});
  user = { phone: "972501234567", phone_confirmed_at: "2026-11-17T10:00:00Z" };
  lists = [{ id: "l1", name: "רשימת קניות", is_active: true }];
  listFilters = {};
  items = [{ name: "חלב", quantity: 2, unit: null, identified: true, barcode: "7290000066318" }];
  allowance = { ok: true, used: 1, limit: 3 };
  household = "h1";
});

describe("POST /api/list/sms", () => {
  it("texts the open list to the person's own confirmed phone", async () => {
    const { status, body } = await call();
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, to: "050-123-4567", used: 1, limit: 3 });
    expect(reserve).toHaveBeenCalledWith("reserve_list_sms");
    expect(sendSms).toHaveBeenCalledWith("+972501234567", "רשימת הקניות (1):\n• חלב ×2");
  });

  it("without a list named, texts the household's main list", async () => {
    await call();
    expect(listFilters).toMatchObject({ household_id: "h1", is_active: true });
  });

  it("texts the list the person is looking at, by name, and only within their household", async () => {
    lists = [{ id: "l2", name: "פארם", is_active: false }];
    const { status } = await call({ list_id: "l2" });
    expect(status).toBe(200);
    expect(listFilters).toMatchObject({ household_id: "h1", id: "l2" });
    expect(listFilters).not.toHaveProperty("is_active");
    expect(sendSms).toHaveBeenCalledWith("+972501234567", "פארם (1):\n• חלב ×2");
  });

  it("a list that is not theirs to send is no list at all", async () => {
    lists = [];
    expect(await call({ list_id: "someone-elses" })).toEqual({ status: 404, body: { error: "no_list" } });
    expect(reserve).not.toHaveBeenCalled();
  });

  it("does nothing when SMS is not set up", async () => {
    vi.stubEnv("SMS019_TOKEN", "");
    expect((await call()).status).toBe(503);
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("turns away someone who is signed out", async () => {
    user = null;
    expect((await call()).status).toBe(401);
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("asks for a phone number when there is none", async () => {
    user = { phone: undefined };
    expect(await call()).toEqual({ status: 409, body: { error: "no_phone" } });
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("does not text a number that was never confirmed by code", async () => {
    user = { phone: "972501234567" };
    expect((await call()).body).toEqual({ error: "no_phone" });
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("does not text a number that is not an Israeli mobile", async () => {
    user = { phone: "14155550123", phone_confirmed_at: "2026-11-17T10:00:00Z" };
    expect((await call()).body).toEqual({ error: "no_phone" });
  });

  it("has nothing to send for an empty list, and spends no allowance", async () => {
    items = [];
    expect(await call()).toEqual({ status: 400, body: { error: "empty" } });
    expect(reserve).not.toHaveBeenCalled();
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("refuses when the person has sent too many in a short while", async () => {
    allowance = { ok: false, reason: "too_often" };
    expect(await call()).toEqual({ status: 429, body: { error: "limited" } });
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("refuses once the household's allowance for the month is used, and says how much it was", async () => {
    allowance = { ok: false, reason: "plan_limit", used: 3, limit: 3 };
    expect(await call()).toEqual({ status: 429, body: { error: "plan_limit", used: 3, limit: 3 } });
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("reports no limit on a plan without one", async () => {
    allowance = { ok: true, used: 7, limit: null };
    expect((await call()).body).toMatchObject({ ok: true, used: 7, limit: null });
  });

  it("fails safe when the allowance cannot be read", async () => {
    allowance = null;
    expect(await call()).toEqual({ status: 500, body: { error: "read_failed" } });
    expect(sendSms).not.toHaveBeenCalled();
  });

  it("reports a failed send, refunds the allowance, and keeps the number and list out of the log", async () => {
    sendSms.mockRejectedValue(new Error("019 said no"));
    expect(await call()).toEqual({ status: 502, body: { error: "send_failed" } });
    // The reserved send is given back by the server, for this person only,
    // so a provider failure costs nothing -- and no RPC lets anyone refund.
    expect(refund).toHaveBeenCalledWith(expect.stringContaining("refund_sms_send"), ["u1"]);
    expect(reserve).not.toHaveBeenCalledWith("release_sms_send");
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toContain("972501234567");
    expect(logged).not.toContain("חלב");
  });

  it("sends nothing when the person has no household to send from", async () => {
    household = null;
    expect(await call()).toEqual({ status: 404, body: { error: "no_list" } });
    expect(sendSms).not.toHaveBeenCalled();
  });
});
