// @vitest-environment node
/**
 * History and insights (20261215000001_history_insights, docs/plans.md): how
 * far back each plan sees, paging, who may read, and what the insights say.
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
type Scan = { scan_id: string; scanned_at: string; name: string; barcode: string; list_name: string; device_name: string | null };
type Page = { since: string | null; more: boolean; scans: Scan[] };
type Insights = {
  available: boolean;
  scans?: number;
  products?: number;
  top?: { name: string; barcode: string; days: number; every_days: number | null }[];
  running_out?: { name: string; barcode: string; every_days: number }[];
  months?: { month: string; scans: number }[];
};

const history = async (user: User, opts: { before?: string; beforeId?: string; limit?: number } = {}, household = user.householdId) =>
  (
    await asUser(user.id, (q) =>
      q<{ h: Page }>(`SELECT public.household_history($1, $2, $3, $4) AS h`, [
        household,
        opts.before ?? null,
        opts.beforeId ?? null,
        opts.limit ?? 50,
      ]),
    )
  )[0]!.h;

const insights = async (user: User) =>
  (await asUser(user.id, (q) => q<{ i: Insights }>(`SELECT public.household_insights($1) AS i`, [user.householdId])))[0]!.i;

/** A scan from `device`, dated `daysAgo` days back. */
const scanAt = async (device: FakeDevice, barcode: string, daysAgo: number): Promise<string> => {
  const reply = await device.scan(barcode);
  const scanId = reply.body.scan_id as string;
  await db().query(`UPDATE public.scans SET scanned_at = now() - make_interval(days => $2) WHERE scan_id = $1`, [scanId, daysAgo]);
  return scanId;
};

/** A household with one paired scanner. */
const withScanner = async () => {
  const user = await createUser();
  const device = new FakeDevice();
  await pairWithCard(device, user.id);
  return { user, device };
};

const days = (iso: string) => (Date.now() - Date.parse(iso)) / 86_400_000;

describe.skipIf(!TEST_DATABASE_URL)("history and insights", () => {
  beforeAll(() => setupTestDb("history"), 60_000);
  afterAll(() => teardownTestDb());

  describe("how far back", () => {
    it("a free household sees the last 30 days", async () => {
      const { user, device } = await withScanner();
      await scanAt(device, "7290000000101", 0);
      await scanAt(device, "7290000000102", 10);
      await scanAt(device, "7290000000103", 31);
      const page = await history(user);
      expect(page.scans.map((s) => s.barcode)).toEqual(["7290000000101", "7290000000102"]);
      expect(days(page.since!)).toBeCloseTo(30, 1);
      expect(page.more).toBe(false);
    });

    it("Plus sees all of it; when Plus ends it is 30 days again, and nothing was lost", async () => {
      const { user, device } = await withScanner();
      await scanAt(device, "7290000000201", 1);
      await scanAt(device, "7290000000202", 200);
      await setPlan(user.householdId, "plus");
      const plus = await history(user);
      expect(plus.since).toBeNull();
      expect(plus.scans).toHaveLength(2);

      await setPlan(user.householdId, "plus", new Date(Date.now() - 1000));
      expect((await history(user)).scans).toHaveLength(1);
      await setPlan(user.householdId, "plus");
      expect((await history(user)).scans).toHaveLength(2);
    });

    it("each scan says what, how many, into which list, and from which scanner", async () => {
      const { user, device } = await withScanner();
      await db().query(`UPDATE public.devices SET name = 'מטבח' WHERE serial = $1`, [device.serial]);
      await scanAt(device, "7290000000301", 0);
      const [scan] = (await history(user)).scans;
      expect(scan).toMatchObject({ barcode: "7290000000301", quantity: 1, list_name: "רשימת קניות", device_name: "מטבח" });
      expect(scan!.name).toBeTruthy();
    });
  });

  describe("pages", () => {
    it("pages newest first, without losing scans made in the same second", async () => {
      const { user, device } = await withScanner();
      const ids: string[] = [];
      for (let i = 0; i < 5; i++) ids.push(await scanAt(device, `729000000040${i}`, 1));
      // All five in the same moment: only the id can order them.
      await db().query(`UPDATE public.scans SET scanned_at = date_trunc('second', now()) WHERE scan_id = ANY($1)`, [ids]);

      const seen: string[] = [];
      let page = await history(user, { limit: 2 });
      seen.push(...page.scans.map((s) => s.scan_id));
      while (page.more) {
        const last = page.scans.at(-1)!;
        page = await history(user, { limit: 2, before: last.scanned_at, beforeId: last.scan_id });
        seen.push(...page.scans.map((s) => s.scan_id));
      }
      expect(seen).toHaveLength(5);
      expect(new Set(seen)).toEqual(new Set(ids));
    });
  });

  describe("who may read", () => {
    it("every member, viewers too; nobody else", async () => {
      const { user, device } = await withScanner();
      await scanAt(device, "7290000000501", 0);
      const viewer = await createUser();
      await joinHousehold(viewer.id, user.householdId, "viewer");
      expect((await history(viewer, {}, user.householdId)).scans).toHaveLength(1);

      const stranger = await createUser();
      await expect(history(stranger, {}, user.householdId)).rejects.toMatchObject({ code: "42501" });
      await expect(
        asUser(stranger.id, (q) => q(`SELECT public.household_insights($1)`, [user.householdId])),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(asUser(null, (q) => q(`SELECT public.household_history($1)`, [user.householdId]))).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        asUser(user.id, (q) => q(`SELECT public.assert_household_member($1)`, [user.householdId])),
      ).rejects.toThrow(/permission denied/);
    });

    it("a scan stays in the history of the household it was made for; a scanner that moved on is not named", async () => {
      const { user, device } = await withScanner();
      await db().query(`UPDATE public.devices SET name = 'מטבח' WHERE serial = $1`, [device.serial]);
      await scanAt(device, "7290000000601", 0);
      const { rows } = await db().query(`SELECT id FROM public.devices WHERE serial = $1`, [device.serial]);
      await commitAsUser(user.id, (q) => q(`SELECT public.release_device($1)`, [rows[0].id]));

      const next = await createUser();
      await pairWithCard(device, next.id);
      await db().query(`UPDATE public.devices SET name = 'הבית החדש' WHERE serial = $1`, [device.serial]);

      const [scan] = (await history(user)).scans;
      expect(scan).toMatchObject({ barcode: "7290000000601", device_name: null });
      // And the new household does not see what was scanned for the old one.
      expect((await history(next)).scans).toHaveLength(0);
    });
  });

  describe("insights", () => {
    it("a free household is told they are not available, and gets nothing else", async () => {
      const { user, device } = await withScanner();
      await scanAt(device, "7290000000701", 0);
      expect(await insights(user)).toEqual({ available: false });
    });

    it("what is bought most, how often, and what is probably running out", async () => {
      const { user, device } = await withScanner();
      await setPlan(user.householdId, "plus");
      const milk = "7290000000801";
      const bread = "7290000000802";
      // Milk every week, the last a week ago; two cartons one day count once.
      await scanAt(device, milk, 21);
      await scanAt(device, milk, 14);
      await scanAt(device, milk, 14);
      await scanAt(device, milk, 7);
      await scanAt(device, bread, 3);
      await scanAt(device, bread, 1);
      // Everything was bought: nothing is on the list now.
      await db().query(`UPDATE public.list_items SET status = 'purchased' WHERE household_id = $1`, [user.householdId]);

      const result = await insights(user);
      expect(result).toMatchObject({ available: true, scans: 6, products: 2 });
      expect(result.top!.map((t) => [t.barcode, t.days, t.every_days])).toEqual([
        [milk, 3, 7],
        [bread, 2, null],
      ]);
      expect(result.running_out!.map((r) => r.barcode)).toEqual([milk]);
      expect(result.months!.reduce((sum, m) => sum + m.scans, 0)).toBe(6);
    });

    it("a scan whose item was removed from the list is not a purchase", async () => {
      const { user, device } = await withScanner();
      await setPlan(user.householdId, "plus");
      await scanAt(device, "7290000001101", 2);
      await db().query(`UPDATE public.list_items SET status = 'removed' WHERE household_id = $1`, [user.householdId]);
      expect(await insights(user)).toMatchObject({ scans: 0, products: 0, top: [] });
      // The history still shows it was scanned.
      expect((await history(user)).scans).toHaveLength(1);
    });

    it("something already on a list is not running out", async () => {
      const { user, device } = await withScanner();
      await setPlan(user.householdId, "plus");
      const milk = "7290000000901";
      for (const d of [21, 14, 7]) await scanAt(device, milk, d);
      // The last scan left it pending on the list.
      expect((await insights(user)).running_out).toEqual([]);
    });

    it("something not bought for two rounds or more is no longer expected", async () => {
      const { user, device } = await withScanner();
      await setPlan(user.householdId, "plus");
      const milk = "7290000001001";
      for (const d of [60, 53, 46]) await scanAt(device, milk, d);
      await db().query(`UPDATE public.list_items SET status = 'purchased' WHERE household_id = $1`, [user.householdId]);
      expect((await insights(user)).running_out).toEqual([]);
    });
  });
});
