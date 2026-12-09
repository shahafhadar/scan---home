import { beforeEach, describe, expect, it, vi } from "vitest";
import { HEALTH_CACHE_MS, checkHealth, forgetHealth, healthReport } from "./health";

beforeEach(() => forgetHealth());

describe("health", () => {
  it("is ok when the database answers", async () => {
    expect(await checkHealth(async () => "ok")).toEqual({ status: "ok", database: "ok" });
  });

  it("is degraded when the database is down or throws", async () => {
    expect(await checkHealth(async () => "down")).toEqual({ status: "degraded", database: "down" });
    forgetHealth();
    expect(await checkHealth(async () => Promise.reject(new Error("paused")))).toMatchObject({ status: "degraded" });
  });

  it("is degraded when the database does not answer in time", async () => {
    vi.useFakeTimers();
    const pending = checkHealth(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(2_100);
    expect(await pending).toMatchObject({ status: "degraded", database: "down" });
    vi.useRealTimers();
  });

  it("asks the database at most once per window", async () => {
    const probe = vi.fn(async () => "ok" as const);
    await checkHealth(probe, 1_000);
    await checkHealth(probe, 1_000 + HEALTH_CACHE_MS - 1);
    expect(probe).toHaveBeenCalledTimes(1);
    await checkHealth(probe, 1_000 + HEALTH_CACHE_MS);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("treats a deployment without a database as not broken", () => {
    expect(healthReport("not_configured")).toEqual({ status: "ok", database: "not_configured" });
  });
});
