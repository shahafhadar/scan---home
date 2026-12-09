/**
 * What /api/health reports. It used to answer "ok" from a constant, so it
 * stayed green while the database was paused and every real route failed.
 * It now asks the database, briefly, and remembers the answer for a few
 * seconds so the endpoint cannot be used to hammer the database.
 */
export type DatabaseState = "ok" | "down" | "not_configured";
export type HealthReport = { status: "ok" | "degraded"; database: DatabaseState };

export const HEALTH_CACHE_MS = 10_000;
export const HEALTH_PROBE_TIMEOUT_MS = 2_000;

export const healthReport = (database: DatabaseState): HealthReport => ({
  // A deployment without a database (an end-to-end run of the screens) is not
  // broken; one whose database does not answer is.
  status: database === "down" ? "degraded" : "ok",
  database,
});

let cached: { at: number; report: HealthReport } | null = null;

/** The current report, probing at most once per HEALTH_CACHE_MS. */
export const checkHealth = async (
  probe: () => Promise<DatabaseState>,
  now: number = Date.now(),
): Promise<HealthReport> => {
  if (cached && now - cached.at < HEALTH_CACHE_MS) return cached.report;
  let database: DatabaseState;
  try {
    database = await Promise.race([
      probe(),
      new Promise<DatabaseState>((resolve) => setTimeout(() => resolve("down"), HEALTH_PROBE_TIMEOUT_MS)),
    ]);
  } catch {
    database = "down";
  }
  cached = { at: now, report: healthReport(database) };
  return cached.report;
};

/** For tests. */
export const forgetHealth = (): void => {
  cached = null;
};
