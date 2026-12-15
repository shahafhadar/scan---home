// @vitest-environment node
/**
 * Texts cost money, so the web server asks the database for an allowance
 * (reserve_list_sms) before it sends the shopping list. The allowance is the
 * household's, per calendar month, by plan; per-person limits stop one person
 * tapping again and again. These run the real migrations as a signed-in
 * person, the way the route reaches them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  TEST_DATABASE_URL,
  asUser,
  commitAsUser,
  createUser,
  joinHousehold,
  setPlan,
  setupTestDb,
  teardownTestDb,
} from "./testing";
import { db } from "./db";

type Answer = { ok: boolean; reason?: string; used?: number; limit?: number | null };

describe.skipIf(!TEST_DATABASE_URL)("SMS allowance", () => {
  beforeAll(() => setupTestDb("sms"), 60_000);
  afterAll(() => teardownTestDb());

  const reserve = async (userId: string): Promise<Answer> =>
    commitAsUser(userId, async (q) => (await q<{ r: Answer }>(`SELECT public.reserve_list_sms() AS r`))[0]!.r);
  const ok = async (userId: string) => (await reserve(userId)).ok;

  /** A person in a Plus household, so the monthly allowance stays out of the way. */
  const plusUser = async () => {
    const user = await createUser();
    await setPlan(user.householdId, "plus");
    return user;
  };

  describe("the household's monthly allowance", () => {
    it("a free household texts its list three times a month", async () => {
      const { id } = await createUser();
      for (let i = 1; i <= 3; i++) expect(await reserve(id)).toEqual({ ok: true, used: i, limit: 3 });
      expect(await reserve(id)).toEqual({ ok: false, reason: "plan_limit", used: 3, limit: 3 });
    });

    it("is shared by everyone in the household", async () => {
      const owner = await createUser();
      const partner = await createUser();
      await joinHousehold(partner.id, owner.householdId);
      expect(await ok(owner.id)).toBe(true);
      expect(await ok(owner.id)).toBe(true);
      expect(await ok(partner.id)).toBe(true);
      expect(await reserve(partner.id)).toMatchObject({ ok: false, reason: "plan_limit" });
      expect(await reserve(owner.id)).toMatchObject({ ok: false, reason: "plan_limit" });
    });

    it("counts against the household the person is working in", async () => {
      const owner = await createUser();
      const guest = await createUser();
      for (let i = 0; i < 3; i++) await reserve(owner.id);
      // The guest joins a household that has used its allowance; their own is untouched.
      await joinHousehold(guest.id, owner.householdId);
      expect(await reserve(guest.id)).toMatchObject({ ok: false, reason: "plan_limit" });
      await db().query(`UPDATE public.profiles SET current_household_id = $1 WHERE user_id = $2`, [guest.householdId, guest.id]);
      expect(await ok(guest.id)).toBe(true);
    });

    it("renews at the start of the month", async () => {
      const { id, householdId } = await createUser();
      for (let i = 0; i < 3; i++) await reserve(id);
      expect(await ok(id)).toBe(false);
      await db().query(
        `UPDATE public.sms_sends SET sent_at = public.plan_month_start() - interval '2 hours' WHERE household_id = $1`,
        [householdId],
      );
      expect(await reserve(id)).toEqual({ ok: true, used: 1, limit: 3 });
    });

    it("a Plus household texts thirty a month", async () => {
      const owner = await plusUser();
      const partner = await createUser();
      await joinHousehold(partner.id, owner.householdId);
      // 29 already sent this month by the partner; the per-person limits are theirs.
      await db().query(
        `INSERT INTO public.sms_sends (user_id, household_id, sent_at)
         SELECT $1, $2, public.plan_month_start() FROM generate_series(1, 29)`,
        [partner.id, owner.householdId],
      );
      expect(await reserve(owner.id)).toEqual({ ok: true, used: 30, limit: 30 });
      expect(await reserve(owner.id)).toEqual({ ok: false, reason: "plan_limit", used: 30, limit: 30 });
    });

    it("goes back to three when Plus ends", async () => {
      const { id, householdId } = await plusUser();
      for (let i = 0; i < 4; i++) expect(await ok(id)).toBe(true);
      await setPlan(householdId, "plus", new Date(Date.now() - 60_000));
      expect(await reserve(id)).toEqual({ ok: false, reason: "plan_limit", used: 4, limit: 3 });
    });

    it("two people tapping at the same moment cannot both take the last text", async () => {
      const owner = await createUser();
      const partner = await createUser();
      await joinHousehold(partner.id, owner.householdId);
      await reserve(owner.id);
      await reserve(owner.id);
      const results = await Promise.all([ok(owner.id), ok(partner.id), ok(partner.id)]);
      expect(results.filter(Boolean)).toHaveLength(1);
    });
  });

  describe("the per-person limits", () => {
    it("lets a person send five an hour, then says no", async () => {
      const { id } = await plusUser();
      for (let i = 0; i < 5; i++) expect(await ok(id)).toBe(true);
      expect(await reserve(id)).toEqual({ ok: false, reason: "too_often" });
    });

    it("counts each person separately", async () => {
      const [a, b] = [await plusUser(), await plusUser()];
      for (let i = 0; i < 5; i++) await reserve(a.id);
      expect(await ok(a.id)).toBe(false);
      expect(await ok(b.id)).toBe(true);
    });

    it("frees up again as the hour passes, but never beyond twenty a day", async () => {
      const { id } = await plusUser();
      for (let i = 0; i < 5; i++) await reserve(id);
      await db().query(`UPDATE public.sms_sends SET sent_at = now() - interval '2 hours' WHERE user_id = $1`, [id]);
      expect(await ok(id)).toBe(true);
      await db().query(
        `INSERT INTO public.sms_sends (user_id, sent_at) SELECT $1, now() - interval '3 hours' FROM generate_series(1, 20)`,
        [id],
      );
      expect(await reserve(id)).toEqual({ ok: false, reason: "too_often" });
    });

    it("two taps at the same moment cannot both squeeze under the limit", async () => {
      const { id } = await plusUser();
      for (let i = 0; i < 4; i++) await reserve(id);
      const results = await Promise.all([ok(id), ok(id), ok(id)]);
      expect(results.filter(Boolean)).toHaveLength(1);
    });
  });

  it("the old yes/no answer follows the same rules, for the code still running", async () => {
    const { id } = await createUser();
    const old = () =>
      commitAsUser(id, async (q) => (await q<{ ok: boolean }>(`SELECT public.reserve_sms_send() AS ok`))[0]!.ok);
    for (let i = 0; i < 3; i++) expect(await old()).toBe(true);
    expect(await old()).toBe(false);
  });

  it("says no to a visitor who is not signed in", async () => {
    // anon has no EXECUTE on either, so the call is refused outright.
    await expect(asUser(null, (q) => q(`SELECT public.reserve_list_sms()`))).rejects.toThrow(/permission denied/);
    await expect(asUser(null, (q) => q(`SELECT public.reserve_sms_send()`))).rejects.toThrow(/permission denied/);
  });

  it("keeps the table and its history out of a person's hands", async () => {
    const { id } = await createUser();
    await reserve(id);
    await expect(asUser(id, (q) => q(`SELECT * FROM public.sms_sends`))).rejects.toThrow(/permission denied/);
    await expect(asUser(id, (q) => q(`INSERT INTO public.sms_sends (user_id) VALUES ($1)`, [id]))).rejects.toThrow(/permission denied/);
    await expect(asUser(id, (q) => q(`DELETE FROM public.sms_sends`))).rejects.toThrow(/permission denied/);
  });
});
