import { afterEach, describe, expect, it, vi } from "vitest";

type Call = [device: unknown, input: { scan_id: string }, opts: { lookup: boolean }];
const ingestScan = vi.fn(async (...[, input]: Call) => ({ scan_id: input.scan_id, status: "added" }));
vi.mock("@/server/scans", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/scans")>()),
  ingestScan: (...args: unknown[]) => ingestScan(...(args as Call)),
}));
vi.mock("@/server/deviceAuth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/deviceAuth")>()),
  authenticateDevice: async () => ({ ok: true, device: { id: "d1", household_id: "h1" } }),
}));
const { POST } = await import("./route");
const { BATCH_LOOKUP_BUDGET_MS } = await import("@/server/scans");

const scans = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ scan_id: `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`, barcode: "7290000066318" }));
const post = (body: unknown) => POST(new Request("https://x/api/v1/scans/batch", { method: "POST", body: JSON.stringify(body) }));

afterEach(() => {
  ingestScan.mockClear();
  vi.useRealTimers();
});

describe("POST /api/v1/scans/batch", () => {
  it("looks names up while there is time, and lists the rest by barcode", async () => {
    vi.useFakeTimers({ now: 0 });
    ingestScan.mockImplementation(async (...[, input]: Call) => {
      vi.setSystemTime(Date.now() + 3_000); // each lookup takes three seconds
      return { scan_id: input.scan_id, status: "added" };
    });
    const response = await post({ scans: scans(5) });
    expect(response.status).toBe(200);
    const lookups = ingestScan.mock.calls.map((call) => call[2].lookup);
    // 0s, 3s, 6s are inside the budget; 9s and 12s are not.
    expect(BATCH_LOOKUP_BUDGET_MS).toBe(8_000);
    expect(lookups).toEqual([true, true, true, false, false]);
    expect((await response.json()).accepted).toHaveLength(5);
  });

  it("refuses an empty or oversized batch", async () => {
    expect((await post({ scans: [] })).status).toBe(400);
    expect((await post({ scans: scans(101) })).status).toBe(400);
  });
});
