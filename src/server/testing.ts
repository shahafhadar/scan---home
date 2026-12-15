/**
 * Test helpers: a throwaway database with the real migrations applied, and a
 * fake device that speaks the firmware's protocol to the real route handlers.
 * Used by the *.test.ts files only.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { closeDb, db } from "./db";
import { signPayload } from "./deviceAuth";

import { POST as registerRoute } from "@/app/api/v1/devices/register/route";
import { POST as resetRoute } from "@/app/api/v1/devices/reset/route";
import { GET as claimStatusRoute } from "@/app/api/v1/devices/claim-status/route";
import { POST as heartbeatRoute } from "@/app/api/v1/devices/heartbeat/route";
import { POST as diagnosticsRoute } from "@/app/api/v1/devices/diagnostics/route";
import { POST as scanRoute } from "@/app/api/v1/scans/route";
import { POST as batchRoute } from "@/app/api/v1/scans/batch/route";
import { GET as firmwareFileRoute } from "@/app/api/v1/firmware/[file]/route";

/** Admin connection to any database on the test server, e.g. postgres://postgres@localhost:5432/postgres */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const root = path.resolve(__dirname, "../..");

/** Creates a fresh database for one test file and points the app at it. */
export const setupTestDb = async (name: string): Promise<void> => {
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await admin.connect();
  const dbName = `scanhome_test_${name}_${process.pid}`;
  await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${dbName}`);
  // Roles are cluster wide, and test files run in parallel, so only one file
  // at a time may run the shim. Advisory locks belong to a database, so the
  // lock is taken here, on the admin database every file shares.
  await admin.query("SELECT pg_advisory_lock(424242)");

  const url = new URL(TEST_DATABASE_URL!);
  url.pathname = `/${dbName}`;
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await client.query(readFileSync(path.join(root, "supabase/test/supabase-shim.sql"), "utf8"));
  } finally {
    await admin.query("SELECT pg_advisory_unlock(424242)");
    await admin.end();
  }
  const dir = path.join(root, "supabase/migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    await client.query(readFileSync(path.join(dir, file), "utf8"));
  }
  await client.end();

  await closeDb();
  process.env.DATABASE_URL = url.toString();
};

export const teardownTestDb = closeDb;

/**
 * A new person, signed up the way Supabase Auth would: household and list
 * included, and signed in on one device (a session). By default they signed
 * up with a confirmed e-mail; `phone` makes a phone-only account instead.
 */
export const createUser = async (
  opts: { phone?: string } = {},
): Promise<{ id: string; listId: string; householdId: string; sessionId: string }> => {
  const id = randomUUID();
  if (opts.phone) {
    await db().query(`INSERT INTO auth.users (id, phone, phone_confirmed_at) VALUES ($1, $2, now())`, [id, opts.phone]);
  } else {
    await db().query(`INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ($1, $2, now())`, [
      id,
      `${id}@example.test`,
    ]);
  }
  const sessionId = await newSession(id);
  const { rows } = await db().query<{ household_id: string; list_id: string }>(
    `SELECT m.household_id, l.id AS list_id
       FROM public.household_members m JOIN public.lists l ON l.household_id = m.household_id AND l.is_active
      WHERE m.user_id = $1`,
    [id],
  );
  return { id, householdId: rows[0]!.household_id, listId: rows[0]!.list_id, sessionId };
};

/**
 * Puts a household on a plan, the way the service's owner does from the SQL
 * editor (docs/processes/plans.md). `endsAt` in the past is a plan that ended.
 */
export const setPlan = async (householdId: string, tier: "free" | "plus", endsAt: Date | null = null): Promise<void> => {
  await db().query(`SELECT public.set_household_plan($1, $2, $3, 'test')`, [householdId, tier, endsAt]);
};

/** Adds a person to a household and makes it their current one, as accepting an invite does. */
export const joinHousehold = async (userId: string, householdId: string, role: "member" | "viewer" = "member"): Promise<void> => {
  await db().query(`INSERT INTO public.household_members (household_id, user_id, role) VALUES ($1, $2, $3)`, [
    householdId,
    userId,
    role,
  ]);
  await db().query(`UPDATE public.profiles SET current_household_id = $1 WHERE user_id = $2`, [householdId, userId]);
};

/** Signs the person in on another device: a new GoTrue session. */
export const newSession = async (userId: string): Promise<string> =>
  (await db().query<{ id: string }>(`INSERT INTO auth.sessions (user_id) VALUES ($1) RETURNING id`, [userId])).rows[0]!.id;

/** The claims GoTrue would put in this person's token, for their newest session unless told otherwise. */
const claimsFor = async (userId: string | null, session?: string | null): Promise<Record<string, unknown>> => {
  if (!userId) return { role: "anon" };
  let sessionId = session;
  if (sessionId === undefined) {
    const { rows } = await db().query<{ id: string }>(
      `SELECT id FROM auth.sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [userId],
    );
    sessionId = rows[0]?.id ?? (await newSession(userId));
  }
  return sessionId === null ? { sub: userId, role: "authenticated" } : { sub: userId, role: "authenticated", session_id: sessionId };
};

/**
 * Runs SQL as a signed-in person (role `authenticated`, auth.uid() = userId),
 * exactly as the web app reaches the database through Supabase. Pass null to
 * run as an anonymous visitor. `session` picks the token's session_id: a
 * specific one, or null for a token that names none. Always rolled back.
 */
export const asUser = async <T>(
  userId: string | null,
  fn: (q: <R extends pg.QueryResultRow>(sql: string, params?: unknown[]) => Promise<R[]>) => Promise<T>,
  opts: { session?: string | null } = {},
): Promise<T> => {
  const claims = await claimsFor(userId, opts.session);
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${userId ? "authenticated" : "anon"}`);
    await client.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    return await fn(async (sql, params) => (await client.query(sql, params)).rows);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
};

/** Same as asUser, but commits. */
export const commitAsUser = async <T>(
  userId: string,
  fn: (q: <R extends pg.QueryResultRow>(sql: string, params?: unknown[]) => Promise<R[]>) => Promise<T>,
  opts: { session?: string | null } = {},
): Promise<T> => {
  const claims = await claimsFor(userId, opts.session);
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE authenticated");
    await client.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const result = await fn(async (sql, params) => (await client.query(sql, params)).rows);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

type Reply = { status: number; body: Record<string, unknown> & { [k: string]: unknown } };

const toReply = async (response: Response): Promise<Reply> => {
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
};

const routes = {
  "GET /api/v1/devices/claim-status": claimStatusRoute,
  "POST /api/v1/devices/reset": resetRoute,
  "POST /api/v1/devices/heartbeat": heartbeatRoute,
  "POST /api/v1/devices/diagnostics": diagnosticsRoute,
  "POST /api/v1/scans": scanRoute,
  "POST /api/v1/scans/batch": batchRoute,
} as const;

/** A device that signs every request exactly the way the firmware does. */
export class FakeDevice {
  secret = randomBytes(32).toString("hex");

  /** Pass a serial to impersonate an existing device with a key of its own. */
  constructor(readonly serial: string = `SC-TEST-${randomBytes(4).toString("hex").toUpperCase()}`) {}

  get secretHash(): string {
    return createHash("sha256").update(this.secret).digest("hex");
  }

  async register(extra: { pairing_code?: string; claim_token?: string } = {}): Promise<Reply> {
    return toReply(
      await registerRoute(
        new Request("http://test/api/v1/devices/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ serial: this.serial, secret_hash: this.secretHash, firmware_version: "test", ...extra }),
        }),
      ),
    );
  }

  /**
   * Mints a new secret: what firmware before 1.4.0 did on a factory reset,
   * and what anyone pretending to be this device would send.
   */
  mintNewSecret(): void {
    this.secret = randomBytes(32).toString("hex");
  }

  /** A factory reset on current firmware: same key, signed report to the server. */
  reset(): Promise<Reply> {
    return this.call("POST /api/v1/devices/reset", {});
  }

  async call(
    route: keyof typeof routes,
    body?: unknown,
    opts: { key?: string; timestamp?: number; raw?: string } = {},
  ): Promise<Reply> {
    const [method, pathname] = route.split(" ") as [string, string];
    const raw = opts.raw ?? (body === undefined ? "" : JSON.stringify(body));
    const timestamp = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
    const request = new Request(`http://test${pathname}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-device-id": this.serial,
        "x-timestamp": timestamp,
        "x-signature": signPayload(opts.key ?? this.secretHash, timestamp, raw),
      },
      body: method === "GET" ? undefined : raw,
    });
    return toReply(await routes[route](request));
  }

  /**
   * Fetches a firmware file the way the firmware does: a GET signed over an
   * empty body. `sign: false` leaves the auth headers off.
   */
  async download(file: string, opts: { sign?: boolean } = {}): Promise<{ status: number; bytes: Buffer; length: string | null }> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const headers: Record<string, string> =
      opts.sign === false
        ? {}
        : { "x-device-id": this.serial, "x-timestamp": timestamp, "x-signature": signPayload(this.secretHash, timestamp, "") };
    const response = await firmwareFileRoute(new Request(`http://test/api/v1/firmware/${file}`, { headers }), {
      params: Promise.resolve({ file }),
    });
    return {
      status: response.status,
      bytes: Buffer.from(await response.arrayBuffer()),
      length: response.headers.get("content-length"),
    };
  }

  scan(barcode: string, scanId: string = randomUUID(), extra: Record<string, unknown> = {}): Promise<Reply> {
    return this.call("POST /api/v1/scans", {
      scan_id: scanId,
      barcode,
      symbology: "EAN13",
      ts: Math.floor(Date.now() / 1000),
      ...extra,
    });
  }
}

/**
 * Issues the card for a device's box, as firmware/tools/device-card.sh does
 * once the route has checked the owner's signature. Returns the code printed on it.
 */
export const issueCard = async (serial: string, code: string = cardCode()): Promise<string> => {
  const { rows } = await db().query<{ r: { ok: boolean } }>(
    `SELECT public.device_provision_card($1, public.card_code_hash($2), now()) AS r`,
    [serial, code],
  );
  if (!rows[0]!.r.ok) throw new Error(`could not issue a card for ${serial}`);
  return code;
};

/** A fresh card code in the printed form, e.g. "K7QF-M2XA-9P4H". */
export const cardCode = (): string => {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const chars = [...randomBytes(12)].map((b) => alphabet[b % 32]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
};

export type PairResult = { ok: boolean; error?: string; device_id?: string; replayed_scans?: number; already?: boolean };

/** The person scans the card's QR (or types its code) in the app. */
export const claimByCard = async (userId: string, code: string, name?: string): Promise<PairResult> =>
  commitAsUser(userId, async (q) => (await q<{ r: PairResult }>(`SELECT public.claim_device_by_card($1, $2) AS r`, [code, name ?? null]))[0]!.r);

/** Registers a device and pairs it to a person's household with its card. */
export const pairWithCard = async (device: FakeDevice, userId: string): Promise<PairResult> => {
  await device.register();
  const result = await claimByCard(userId, await issueCard(device.serial));
  if (!result.ok) throw new Error(`pairing failed: ${result.error}`);
  return result;
};
