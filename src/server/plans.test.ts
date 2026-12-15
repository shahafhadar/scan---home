// @vitest-environment node
/**
 * Plans (20261214000001_household_plans, docs/plans.md): what a free and a
 * Plus household may add, that nothing already there stops working when Plus
 * ends, and that nobody in the app can change a plan. The texted-list
 * allowance has its own file, smsAllowance.test.ts.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "./db";
import {
  FakeDevice,
  TEST_DATABASE_URL,
  asUser,
  claimByCard,
  commitAsUser,
  createUser,
  issueCard,
  pairWithCard,
  setPlan,
  setupTestDb,
  teardownTestDb,
} from "./testing";

type User = Awaited<ReturnType<typeof createUser>>;
type Plan = {
  household_id: string;
  tier: "free" | "plus";
  ends_at: string | null;
  limits: Record<string, number | null>;
  plus: Record<string, number | null>;
  usage: Record<string, number>;
};

const myPlan = async (user: User) =>
  (await asUser(user.id, (q) => q<{ p: Plan | null }>(`SELECT public.my_plan() AS p`)))[0]!.p;

const invite = async (owner: User, email = `${randomUUID()}@example.test`) =>
  (
    await commitAsUser(owner.id, (q) =>
      q<{ token: string }>(`SELECT public.create_household_invite($1, $2, 'member') AS token`, [owner.householdId, email]),
    )
  )[0]!.token;

/** What inviting did: the token, or the error's message. */
const tryInvite = async (owner: User): Promise<string> => {
  try {
    return await invite(owner);
  } catch (error) {
    return `error: ${(error as Error).message}`;
  }
};

const accept = async (user: User, token: string) =>
  (await commitAsUser(user.id, (q) => q<{ r: Record<string, unknown> }>(`SELECT public.accept_household_invite($1) AS r`, [token])))[0]!.r;

/** A new person who accepts an invite to `owner`'s household. */
const joinByInvite = async (owner: User) => {
  const guest = await createUser();
  const result = await accept(guest, await invite(owner, `${guest.id}@example.test`));
  return { guest, result };
};

const FREE = { sms_per_month: 3, devices: 1, lists: 1, members: 3, history_days: 30 };
const PLUS = { sms_per_month: 30, devices: 5, lists: 10, members: null, history_days: null };

describe.skipIf(!TEST_DATABASE_URL)("plans", () => {
  beforeAll(() => setupTestDb("plans"), 60_000);
  afterAll(() => teardownTestDb());

  describe("what a household is on", () => {
    it("a new household is free, with what it uses", async () => {
      const user = await createUser();
      expect(await myPlan(user)).toEqual({
        household_id: user.householdId,
        tier: "free",
        ends_at: null,
        // The person who made the household owns it, and can try Plus once.
        role: "owner",
        can_upgrade: true,
        trial: { available: true, active: false, days: 14 },
        limits: FREE,
        plus: PLUS,
        usage: { sms_per_month: 0, devices: 0, lists: 1, members: 1 },
      });
    });

    it("Plus until a date, then free again on its own", async () => {
      const user = await createUser();
      const until = new Date(Date.now() + 30 * 24 * 3600_000);
      await setPlan(user.householdId, "plus", until);
      const plan = (await myPlan(user))!;
      expect(plan.tier).toBe("plus");
      expect(plan.limits).toEqual(PLUS);
      expect(new Date(plan.ends_at!).getTime()).toBe(until.getTime());

      await setPlan(user.householdId, "plus", new Date(Date.now() - 1000));
      expect(await myPlan(user)).toMatchObject({ tier: "free", ends_at: null, limits: FREE });
    });

    it("every change is recorded", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      await setPlan(user.householdId, "free");
      const { rows } = await db().query(
        `SELECT meta->>'tier' AS tier FROM public.security_events
          WHERE event = 'plan_changed' AND meta->>'household' = $1 ORDER BY id`,
        [user.householdId],
      );
      expect(rows.map((r) => r.tier)).toEqual(["plus", "free"]);
    });

    it("everyone in the household sees it, viewers too", async () => {
      const owner = await createUser();
      await setPlan(owner.householdId, "plus");
      const viewer = await createUser();
      await accept(
        viewer,
        (
          await commitAsUser(owner.id, (q) =>
            q<{ token: string }>(`SELECT public.create_household_invite($1, $2, 'viewer') AS token`, [
              owner.householdId,
              `${viewer.id}@example.test`,
            ]),
          )
        )[0]!.token,
      );
      expect(await myPlan(viewer)).toMatchObject({ household_id: owner.householdId, tier: "plus" });
    });
  });

  describe("nobody in the app can change a plan", () => {
    it("granting is refused to a signed-in person, even for their own household", async () => {
      const user = await createUser();
      await expect(
        asUser(user.id, (q) => q(`SELECT public.set_household_plan($1, 'plus')`, [user.householdId])),
      ).rejects.toThrow(/permission denied/);
    });

    it("the plan tables are closed to people and visitors", async () => {
      const user = await createUser();
      for (const who of [user.id, null]) {
        await expect(asUser(who, (q) => q(`SELECT * FROM public.household_plans`))).rejects.toThrow(/permission denied/);
        await expect(asUser(who, (q) => q(`SELECT * FROM public.plan_limits`))).rejects.toThrow(/permission denied/);
        await expect(
          asUser(who, (q) => q(`INSERT INTO public.household_plans (household_id, tier) VALUES ($1, 'plus')`, [user.householdId])),
        ).rejects.toThrow(/permission denied/);
      }
    });

    it("the helpers behind the limits are not callable from the app", async () => {
      const user = await createUser();
      for (const sql of [
        `SELECT public.household_tier($1)`,
        `SELECT public.plan_limit($1, 'devices')`,
        `SELECT public.household_seats_taken($1)`,
      ]) {
        await expect(asUser(user.id, (q) => q(sql, [user.householdId]))).rejects.toThrow(/permission denied/);
      }
      await expect(asUser(null, (q) => q(`SELECT public.my_plan()`))).rejects.toThrow(/permission denied/);
    });

    it("a limit that does not exist is an error, not 'no limit'", async () => {
      const user = await createUser();
      await expect(db().query(`SELECT public.plan_limit($1, 'scanners')`, [user.householdId])).rejects.toThrow(
        /unknown plan limit/,
      );
    });
  });

  describe("scanners", () => {
    it("a free household has room for one", async () => {
      const user = await createUser();
      await pairWithCard(new FakeDevice(), user.id);
      const second = new FakeDevice();
      await second.register();
      expect(await claimByCard(user.id, await issueCard(second.serial))).toMatchObject({
        ok: false,
        reason: "plan_limit",
        limit: "devices",
        max: 1,
      });
      expect((await myPlan(user))!.usage.devices).toBe(1);
    });

    it("a Plus household has room for five", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      for (let i = 0; i < 5; i++) await pairWithCard(new FakeDevice(), user.id);
      const sixth = new FakeDevice();
      await sixth.register();
      const result = await claimByCard(user.id, await issueCard(sixth.serial));
      expect(result).toMatchObject({ ok: false, reason: "plan_limit", max: 5 });
      expect(result.error).toMatch(/5/);
    });

    it("the only scanner pairs again after a factory reset", async () => {
      const user = await createUser();
      const device = new FakeDevice();
      await device.register();
      const code = await issueCard(device.serial);
      expect((await claimByCard(user.id, code)).ok).toBe(true);
      expect((await device.reset()).status).toBe(200);
      expect(await claimByCard(user.id, code)).toMatchObject({ ok: true });
    });

    it("scanning the card of a scanner already in the household is not a new one", async () => {
      const user = await createUser();
      const device = new FakeDevice();
      await device.register();
      const code = await issueCard(device.serial);
      await claimByCard(user.id, code);
      expect(await claimByCard(user.id, code)).toMatchObject({ ok: true, already: true });
    });

    it("when Plus ends, every scanner already paired keeps scanning", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const devices = [new FakeDevice(), new FakeDevice(), new FakeDevice()];
      for (const device of devices) await pairWithCard(device, user.id);
      await setPlan(user.householdId, "plus", new Date(Date.now() - 1000));

      for (const [i, device] of devices.entries()) {
        expect((await device.call("POST /api/v1/devices/heartbeat", {})).status).toBe(200);
        expect((await device.scan(`729000000000${i}`)).body.status).toBe("added");
      }
      // Only adding a fourth is refused.
      const fourth = new FakeDevice();
      await fourth.register();
      expect(await claimByCard(user.id, await issueCard(fourth.serial))).toMatchObject({ ok: false, reason: "plan_limit" });
    });

    it("when Plus has ended, a scanner that is reset has left, and pairing it again is adding one", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const kept = new FakeDevice();
      await pairWithCard(kept, user.id);
      const reset = new FakeDevice();
      await reset.register();
      const code = await issueCard(reset.serial);
      expect((await claimByCard(user.id, code)).ok).toBe(true);
      await setPlan(user.householdId, "free");

      // A reset takes the scanner out of the household, as releasing it does.
      expect((await reset.reset()).status).toBe(200);
      expect(await claimByCard(user.id, code)).toMatchObject({ ok: false, reason: "plan_limit" });
      // The one that was not reset is untouched.
      expect((await kept.scan("7290000000001")).body.status).toBe("added");
    });

    it("releasing the scanner makes room for another", async () => {
      const user = await createUser();
      const first = new FakeDevice();
      const { device_id } = await pairWithCard(first, user.id);
      await commitAsUser(user.id, (q) => q(`SELECT public.release_device($1)`, [device_id]));
      await pairWithCard(new FakeDevice(), user.id);
      expect((await myPlan(user))!.usage.devices).toBe(1);
    });
  });

  describe("people", () => {
    it("a free household has three places: members and open invites together", async () => {
      const owner = await createUser();
      expect((await joinByInvite(owner)).result).toMatchObject({ ok: true });
      await invite(owner); // open, not yet used
      expect((await myPlan(owner))!.usage.members).toBe(3);
      expect(await tryInvite(owner)).toBe("error: plan_limit");
    });

    it("taking back an open invite frees its place", async () => {
      const owner = await createUser();
      await invite(owner);
      const token = await invite(owner);
      expect(await tryInvite(owner)).toBe("error: plan_limit");
      await commitAsUser(owner.id, (q) => q(`SELECT public.revoke_household_invite($1)`, [token]));
      expect(await tryInvite(owner)).not.toMatch(/^error/);
    });

    it("an expired invite no longer takes a place", async () => {
      const owner = await createUser();
      await invite(owner);
      await invite(owner);
      await db().query(`UPDATE public.household_invites SET expires_at = now() - interval '1 minute' WHERE household_id = $1`, [
        owner.householdId,
      ]);
      expect(await tryInvite(owner)).not.toMatch(/^error/);
    });

    it("a Plus household has no limit", async () => {
      const owner = await createUser();
      await setPlan(owner.householdId, "plus");
      for (let i = 0; i < 4; i++) expect((await joinByInvite(owner)).result).toMatchObject({ ok: true });
      expect(await tryInvite(owner)).not.toMatch(/^error/);
      expect((await myPlan(owner))!.usage.members).toBe(6);
    });

    it("when Plus ends, everyone stays, but an invite from before cannot add a fourth", async () => {
      const owner = await createUser();
      await setPlan(owner.householdId, "plus");
      for (let i = 0; i < 3; i++) await joinByInvite(owner);
      const late = await createUser();
      const token = await invite(owner, `${late.id}@example.test`);
      await setPlan(owner.householdId, "free");

      expect(await accept(late, token)).toMatchObject({ ok: false, reason: "plan_limit" });
      const { rows } = await db().query(`SELECT count(*)::int AS n FROM public.household_members WHERE household_id = $1`, [
        owner.householdId,
      ]);
      expect(rows[0].n).toBe(4);
      expect(await tryInvite(owner)).toBe("error: plan_limit");
    });

    it("someone already in a full household can still use another invite to it", async () => {
      const owner = await createUser();
      await setPlan(owner.householdId, "plus");
      const { guest } = await joinByInvite(owner);
      for (let i = 0; i < 2; i++) await joinByInvite(owner);
      const again = await invite(owner, `${guest.id}@example.test`);
      await setPlan(owner.householdId, "free");
      expect(await accept(guest, again)).toMatchObject({ ok: true, already: true });
    });
  });
});
