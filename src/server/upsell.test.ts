// @vitest-environment node
/**
 * The way up to Plus (20261215000002_plus_upsell, docs/plans.md): the free
 * trial, what my_plan() tells a screen about who is asking, the count of
 * which offers lead anywhere, and the history's "older than the window".
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "./db";
import {
  FakeDevice,
  TEST_DATABASE_URL,
  asUser,
  commitAsUser,
  createUser,
  joinHousehold,
  pairWithCard,
  setPlan,
  setupTestDb,
  teardownTestDb,
} from "./testing";

type User = Awaited<ReturnType<typeof createUser>>;
type Plan = {
  tier: "free" | "plus";
  ends_at: string | null;
  role: string;
  can_upgrade: boolean;
  trial: { available: boolean; active: boolean; days: number };
  limits: Record<string, number | null>;
  usage: Record<string, number>;
};

const call = async <R extends Record<string, unknown>>(user: User | string, sql: string, params: unknown[] = []) =>
  (await commitAsUser(typeof user === "string" ? user : user.id, (q) => q<R>(sql, params)))[0];

/** "ok", or what refused it: the message for our own refusals, else the SQLSTATE. */
const attempt = async (user: User | string, sql: string, params: unknown[] = []): Promise<string> => {
  try {
    await call(user, sql, params);
    return "ok";
  } catch (error) {
    const e = error as { code?: string; message: string };
    return e.code === "P0001" ? e.message : (e.code ?? e.message);
  }
};

const startTrial = (user: User, moment: string | null = null) => attempt(user, `SELECT public.start_plus_trial($1)`, [moment]);

const planOf = async (user: User): Promise<Plan> =>
  (await asUser(user.id, (q) => q<{ p: Plan }>(`SELECT public.my_plan() AS p`)))[0]!.p;

/** A member or viewer of someone else's household, working in it. */
const joiner = async (household: string, role: "member" | "viewer") => {
  const person = await createUser();
  await joinHousehold(person.id, household, role);
  return person;
};

/** The trial ran out: its Plus ends, the way a plan with an `ends_at` does. */
const endPlus = (householdId: string) =>
  db().query(`UPDATE public.household_plans SET ends_at = now() - interval '1 minute' WHERE household_id = $1`, [householdId]);

const prompts = async (householdId: string) =>
  (
    await db().query<{ moment: string; action: string }>(
      `SELECT moment, action FROM public.upgrade_prompts WHERE household_id = $1 ORDER BY id`,
      [householdId],
    )
  ).rows;

describe.skipIf(!TEST_DATABASE_URL)("the way up to Plus", () => {
  beforeAll(() => setupTestDb("upsell"), 60_000);
  afterAll(() => teardownTestDb());

  describe("the free trial", () => {
    it("an owner starts it: Plus for 14 days, on the plan the service's owner would write", async () => {
      const user = await createUser();
      const before = await planOf(user);
      expect(before).toMatchObject({ tier: "free", role: "owner", can_upgrade: true, trial: { available: true, active: false, days: 14 } });

      const reply = await call<{ r: { ok: boolean; ends_at: string } }>(user, `SELECT public.start_plus_trial('sms') AS r`);
      expect(reply!.r.ok).toBe(true);
      expect((Date.parse(reply!.r.ends_at) - Date.now()) / 86_400_000).toBeCloseTo(14, 1);

      const after = await planOf(user);
      expect(after).toMatchObject({ tier: "plus", trial: { available: false, active: true } });
      expect(after.limits).toMatchObject({ lists: 10, devices: 5, history_days: null });
      const { rows } = await db().query(
        `SELECT reason FROM public.household_plans WHERE household_id = $1 AND tier = 'plus'`,
        [user.householdId],
      );
      expect(rows).toEqual([{ reason: "trial" }]);
      const events = await db().query(`SELECT meta FROM public.security_events WHERE event = 'plan_changed' AND meta->>'household' = $1`, [
        user.householdId,
      ]);
      expect(events.rows.at(-1)!.meta).toMatchObject({ tier: "plus", reason: "trial" });
    });

    it("once per household: not while it runs, and not again after it ended", async () => {
      const user = await createUser();
      expect(await startTrial(user)).toBe("ok");
      expect(await startTrial(user)).toBe("already_plus");
      await endPlus(user.householdId);
      expect(await startTrial(user)).toBe("trial_used");
      expect(await planOf(user)).toMatchObject({ tier: "free", trial: { available: false, active: false } });
    });

    it("a household already on Plus is not offered one", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      expect(await startTrial(user)).toBe("already_plus");
      expect(await planOf(user)).toMatchObject({ tier: "plus", trial: { available: false, active: false } });
    });

    it("only an owner: not a member, not a viewer, not a visitor", async () => {
      const owner = await createUser();
      const member = await joiner(owner.householdId, "member");
      const viewer = await joiner(owner.householdId, "viewer");
      expect(await startTrial(member)).toBe("42501");
      expect(await startTrial(viewer)).toBe("42501");
      await expect(asUser(null, (q) => q(`SELECT public.start_plus_trial()`))).rejects.toThrow(/permission denied/);
      expect(await planOf(owner)).toMatchObject({ tier: "free", trial: { available: true } });
    });

    it("two taps at once start one trial", async () => {
      const user = await createUser();
      const results = await Promise.all([startTrial(user), startTrial(user)]);
      expect(results.sort()).toEqual(["already_plus", "ok"]);
      const { rows } = await db().query(`SELECT count(*)::int AS n FROM public.plan_trials WHERE household_id = $1`, [user.householdId]);
      expect(rows[0].n).toBe(1);
    });

    it("the trial is the household's: every member has Plus while it runs, and no one can start it for another", async () => {
      const owner = await createUser();
      const member = await joiner(owner.householdId, "member");
      expect(await startTrial(owner)).toBe("ok");
      expect(await planOf(member)).toMatchObject({ tier: "plus", role: "member", can_upgrade: false, trial: { active: true } });
      // Someone else's own household is untouched.
      const other = await createUser();
      expect(await planOf(other)).toMatchObject({ tier: "free", trial: { available: true } });
    });

    it("when it ends, what was made stays and only more is refused", async () => {
      const user = await createUser();
      expect(await startTrial(user)).toBe("ok");
      await call(user, `SELECT public.create_list($1, 'פארם')`, [user.householdId]);
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      const second = new FakeDevice();
      await pairWithCard(second, user.id);

      await endPlus(user.householdId);

      const plan = await planOf(user);
      expect(plan.tier).toBe("free");
      expect(plan.usage).toMatchObject({ lists: 2, devices: 2 });
      expect(await attempt(user, `SELECT public.create_list($1, 'עוד')`, [user.householdId])).toBe("plan_limit");
      // The scanners keep working.
      expect((await device.scan("7290000009001")).status).toBe(200);
      expect((await second.scan("7290000009002")).status).toBe(200);
    });
  });

  describe("what my_plan tells a screen about who is asking", () => {
    it("owner, member and viewer", async () => {
      const owner = await createUser();
      const member = await joiner(owner.householdId, "member");
      const viewer = await joiner(owner.householdId, "viewer");
      expect(await planOf(owner)).toMatchObject({ role: "owner", can_upgrade: true });
      expect(await planOf(member)).toMatchObject({ role: "member", can_upgrade: false });
      expect(await planOf(viewer)).toMatchObject({ role: "viewer", can_upgrade: false });
    });
  });

  describe("counting which offers lead anywhere", () => {
    it("a member reports an offer shown and turned down; the trial is counted where it starts", async () => {
      const owner = await createUser();
      const member = await joiner(owner.householdId, "member");
      await call(member, `SELECT public.log_upgrade_prompt('sms', 'shown')`);
      await call(member, `SELECT public.log_upgrade_prompt('sms', 'dismissed')`);
      expect(await startTrial(owner, "device")).toBe("ok");
      expect(await prompts(owner.householdId)).toEqual([
        { moment: "sms", action: "shown" },
        { moment: "sms", action: "dismissed" },
        { moment: "device", action: "trial" },
      ]);
    });

    it("a screen cannot claim a trial it did not start, or a moment that does not exist", async () => {
      const user = await createUser();
      await call(user, `SELECT public.log_upgrade_prompt('sms', 'trial')`);
      await call(user, `SELECT public.log_upgrade_prompt('somewhere', 'shown')`);
      await call(user, `SELECT public.log_upgrade_prompt('sms', 'whatever')`);
      expect(await prompts(user.householdId)).toEqual([]);
    });

    it("a household's count cannot grow without end", async () => {
      const user = await createUser();
      for (let i = 0; i < 55; i++) await call(user, `SELECT public.log_upgrade_prompt('list', 'shown')`);
      expect(await prompts(user.householdId)).toHaveLength(50);
    });

    it("closed to anyone not in the household, to visitors, and to reading", async () => {
      const user = await createUser();
      await expect(asUser(null, (q) => q(`SELECT public.log_upgrade_prompt('sms', 'shown')`))).rejects.toThrow(/permission denied/);
      for (const sql of [
        `SELECT * FROM public.upgrade_prompts`,
        `SELECT * FROM public.plan_trials`,
        `INSERT INTO public.plan_trials (household_id) VALUES ('${user.householdId}')`,
        `SELECT public.note_upgrade_prompt('${user.householdId}', 'sms', 'shown')`,
        `SELECT public.plan_trial_days()`,
      ]) {
        expect(await attempt(user, sql), sql).toBe("42501");
      }
    });
  });

  describe("how many scans the plan's window hides", () => {
    /** A scan from `device`, dated `daysAgo` days back. */
    const scanAt = async (device: FakeDevice, barcode: string, daysAgo: number) => {
      const reply = await device.scan(barcode);
      await db().query(`UPDATE public.scans SET scanned_at = now() - make_interval(days => $2) WHERE scan_id = $1`, [
        reply.body.scan_id,
        daysAgo,
      ]);
    };
    const page = async (user: User, before: { at: string; id: string } | null = null) =>
      (
        await asUser(user.id, (q) =>
          q<{ h: { older: number | null; scans: { scanned_at: string; scan_id: string }[]; more: boolean } }>(
            `SELECT public.household_history($1, $2, $3, 1) AS h`,
            [user.householdId, before?.at ?? null, before?.id ?? null],
          ),
        )
      )[0]!.h;

    it("a free household is told how many are older, on the first page only; Plus has no window", async () => {
      const user = await createUser();
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      await scanAt(device, "7290000009101", 2);
      await scanAt(device, "7290000009102", 12);
      await scanAt(device, "7290000009103", 40);
      await scanAt(device, "7290000009104", 90);

      const first = await page(user);
      expect(first.older).toBe(2);
      expect(first.more).toBe(true);
      const next = await page(user, { at: first.scans[0]!.scanned_at, id: first.scans[0]!.scan_id });
      expect(next.older).toBeNull();

      await setPlan(user.householdId, "plus");
      expect((await page(user)).older).toBeNull();
    });

    it("nothing older, nothing to say", async () => {
      const user = await createUser();
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      await scanAt(device, "7290000009201", 1);
      expect((await page(user)).older).toBe(0);
    });
  });
});
