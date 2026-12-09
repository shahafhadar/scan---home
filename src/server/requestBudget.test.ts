// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as registerRoute } from "@/app/api/v1/devices/register/route";
import { db } from "./db";
import { BUDGETS, callerAddress, hashAddress } from "./requestBudget";
import { FakeDevice, TEST_DATABASE_URL, asUser, createUser, setupTestDb, teardownTestDb } from "./testing";

const take = async (bucket: string, key: string, max = 3, seconds = 3600) =>
  (await db().query(`SELECT public.take_request_budget($1, $2, $3, make_interval(secs => $4)) AS ok`, [bucket, key, max, seconds]))
    .rows[0].ok as boolean;

const registerFrom = (address: string | null, serial = new FakeDevice().serial) =>
  registerRoute(
    new Request("https://app.test/api/v1/devices/register", {
      method: "POST",
      headers: { "content-type": "application/json", ...(address ? { "x-forwarded-for": `${address}, 10.0.0.1` } : {}) },
      body: JSON.stringify({ serial, secret_hash: "a".repeat(64) }),
    }),
  );

describe("callerAddress and hashAddress", () => {
  it("takes the first address Vercel reports, and never stores it in the clear", () => {
    const request = new Request("https://x/", { headers: { "x-forwarded-for": "203.0.113.7, 10.0.0.1" } });
    expect(callerAddress(request)).toBe("203.0.113.7");
    expect(hashAddress("203.0.113.7")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAddress("203.0.113.7")).not.toContain("203");
    expect(callerAddress(new Request("https://x/"))).toBeNull();
  });
});

describe.skipIf(!TEST_DATABASE_URL)("request budget", () => {
  beforeAll(() => setupTestDb("budget"), 60_000);
  afterAll(() => teardownTestDb());

  it("allows up to the limit per key, then refuses", async () => {
    expect(await take("b1", "k1")).toBe(true);
    expect(await take("b1", "k1")).toBe(true);
    expect(await take("b1", "k1")).toBe(true);
    expect(await take("b1", "k1")).toBe(false);
  });

  it("counts each key and each bucket separately", async () => {
    for (let i = 0; i < 3; i++) await take("b2", "k-a");
    expect(await take("b2", "k-a")).toBe(false);
    expect(await take("b2", "k-b")).toBe(true);
    expect(await take("b3", "k-a")).toBe(true);
  });

  it("forgets requests older than the window", async () => {
    for (let i = 0; i < 3; i++) await take("b4", "k1");
    await db().query(`UPDATE public.request_budget SET at = now() - interval '2 hours' WHERE bucket = 'b4'`);
    expect(await take("b4", "k1")).toBe(true);
  });

  it("is the server's alone", async () => {
    const user = await createUser();
    await expect(asUser(user.id, (q) => q(`SELECT public.take_request_budget('x', 'y', 1, '1 hour')`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(asUser(user.id, (q) => q(`SELECT * FROM public.request_budget`))).rejects.toThrow(/permission denied/);
  });

  it("stops a flood of registrations from one address, and only that one", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < BUDGETS.register.max + 1; i++) statuses.push((await registerFrom("198.51.100.9")).status);
    expect(statuses.slice(0, BUDGETS.register.max).every((s) => s === 201)).toBe(true);
    const refused = await registerFrom("198.51.100.9");
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBeTruthy();
    expect((await registerFrom("198.51.100.10")).status).toBe(201);
  });

  it("lets a request with no address through (a local run)", async () => {
    expect((await registerFrom(null)).status).toBe(201);
  });
});
