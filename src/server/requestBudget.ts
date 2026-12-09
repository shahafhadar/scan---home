import { createHmac } from "node:crypto";
import { json } from "./deviceAuth";
import { one } from "./db";

/**
 * Limits on the routes anyone can call without signing anything
 * (take_request_budget). Keyed by the caller's address as Vercel reports it
 * -- Vercel sets x-forwarded-for itself, so a caller cannot choose it --
 * hashed before it reaches the database.
 *
 * A limit guards against floods, not access, so it fails open: no address
 * (a local run) or a database error lets the request through.
 */
export type Budget = { bucket: string; max: number; windowSeconds: number };

export const BUDGETS = {
  register: { bucket: "register", max: 30, windowSeconds: 3600 },
  cards: { bucket: "cards", max: 30, windowSeconds: 3600 },
  firmwareUpload: { bucket: "firmware-upload", max: 10, windowSeconds: 3600 },
} as const satisfies Record<string, Budget>;

export const callerAddress = (request: Request): string | null =>
  request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || null;

const pepper = (): string => process.env.REQUEST_PEPPER || process.env.DATABASE_URL || "scan-home";

export const hashAddress = (address: string): string =>
  createHmac("sha256", pepper()).update(`address:${address}`).digest("hex");

/** Null when the request may go on; otherwise the 429 to send back. */
export const overBudget = async (request: Request, budget: Budget): Promise<Response | null> => {
  const address = callerAddress(request);
  if (!address) return null;
  try {
    const row = await one<{ ok: boolean }>(`SELECT public.take_request_budget($1, $2, $3, make_interval(secs => $4)) AS ok`, [
      budget.bucket,
      hashAddress(address),
      budget.max,
      budget.windowSeconds,
    ]);
    if (row?.ok !== false) return null;
  } catch (error) {
    console.error("request-budget:", error instanceof Error ? error.message : "unexpected failure");
    return null;
  }
  const response = json({ error: "too many requests" }, 429);
  response.headers.set("retry-after", String(Math.min(budget.windowSeconds, 600)));
  return response;
};
