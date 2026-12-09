import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", () => ({ one: vi.fn(async () => undefined) }));
const { lookupOnline } = await import("./openFoodFacts");
const { one } = await import("./db");

const respond = (product: unknown) =>
  vi.fn(async () => new Response(JSON.stringify({ product }), { status: 200 }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.mocked(one).mockResolvedValue(undefined);
});

describe("lookupOnline", () => {
  it("stays off unless switched on", async () => {
    const fetchMock = respond({ product_name: "Milk" });
    vi.stubGlobal("fetch", fetchMock);
    expect(await lookupOnline("7290000066318", "h1")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prefers the Hebrew name and adds the brand", async () => {
    vi.stubEnv("OPEN_FOOD_FACTS", "true");
    const fetchMock = respond({ product_name: "Milk 3%", product_name_he: "חלב 3%", brands: "תנובה, Tnuva" });
    vi.stubGlobal("fetch", fetchMock);
    expect(await lookupOnline("7290000066318", "h1")).toBe("חלב 3% תנובה");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("user-agent")).toMatch(/^ScanHome\//);
  });

  it("does not ask when the barcode is already known", async () => {
    vi.stubEnv("OPEN_FOOD_FACTS", "true");
    vi.mocked(one).mockResolvedValue({ "?column?": 1 });
    const fetchMock = respond({ product_name: "Milk" });
    vi.stubGlobal("fetch", fetchMock);
    expect(await lookupOnline("7290000066318", "h1")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never fails the scan when the service does", async () => {
    vi.stubEnv("OPEN_FOOD_FACTS", "true");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("timeout"); }));
    expect(await lookupOnline("7290000066318", "h1")).toBeNull();
  });

  it("asks only the shared catalog and this household's own names, not other households'", async () => {
    vi.stubEnv("OPEN_FOOD_FACTS", "true");
    vi.stubGlobal("fetch", respond({ product_name: "x" }));
    await lookupOnline("7290000066318", "h-mine");
    const [sql, params] = vi.mocked(one).mock.calls.at(-1)!;
    expect(sql).toContain("household_id = $2");
    expect(params).toEqual(["7290000066318", "h-mine"]);
  });
});
