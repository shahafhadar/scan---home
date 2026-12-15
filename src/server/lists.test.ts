// @vitest-environment node
/**
 * Several lists per household (20261214000002_multiple_lists, docs/plans.md):
 * the plan's limit, who may change lists, the main list, a scanner's own
 * list, archiving and bringing back, and what stays when Plus ends.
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

const createList = async (user: User, name: string) =>
  (await call<{ id: string }>(user, `SELECT public.create_list($1, $2) AS id`, [user.householdId, name]))!.id;

/** The household's open lists, oldest first. */
const openLists = async (householdId: string) =>
  (
    await db().query<{ id: string; name: string; is_active: boolean }>(
      `SELECT id, name, is_active FROM public.lists WHERE household_id = $1 AND archived_at IS NULL ORDER BY created_at, id`,
      [householdId],
    )
  ).rows;

const mainList = async (householdId: string) => (await openLists(householdId)).find((l) => l.is_active)!.id;

const deviceRow = async (device: FakeDevice) =>
  (await db().query<{ id: string; target_list_id: string | null }>(`SELECT id, target_list_id FROM public.devices WHERE serial = $1`, [device.serial]))
    .rows[0]!;

let barcode = 7290000100000;
/** Where a fresh scan from this device lands. */
const scanLandsIn = async (device: FakeDevice) => (await device.scan(String(barcode++))).body.list_id as string;

describe.skipIf(!TEST_DATABASE_URL)("lists", () => {
  beforeAll(() => setupTestDb("lists"), 60_000);
  afterAll(() => teardownTestDb());

  describe("how many", () => {
    it("a free household keeps one open list", async () => {
      const user = await createUser();
      expect(await attempt(user, `SELECT public.create_list($1, 'פארם')`, [user.householdId])).toBe("plan_limit");
      expect(await openLists(user.householdId)).toHaveLength(1);
    });

    it("a Plus household keeps ten", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      for (let i = 2; i <= 10; i++) await createList(user, `רשימה ${i}`);
      expect(await attempt(user, `SELECT public.create_list($1, 'עוד אחת')`, [user.householdId])).toBe("plan_limit");
      const plan = await asUser(user.id, (q) => q<{ p: { usage: { lists: number } } }>(`SELECT public.my_plan() AS p`));
      expect(plan[0]!.p.usage.lists).toBe(10);
    });

    it("two at once cannot both take the last place", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      for (let i = 2; i <= 9; i++) await createList(user, `רשימה ${i}`);
      const results = await Promise.all([
        attempt(user, `SELECT public.create_list($1, 'א')`, [user.householdId]),
        attempt(user, `SELECT public.create_list($1, 'ב')`, [user.householdId]),
      ]);
      expect(results.sort()).toEqual(["ok", "plan_limit"]);
      expect(await openLists(user.householdId)).toHaveLength(10);
    });

    it("a new list is not the main list; the one the household had stays main", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const id = await createList(user, "  חומרי   ניקוי ");
      const lists = await openLists(user.householdId);
      expect(lists.find((l) => l.id === id)).toMatchObject({ name: "חומרי ניקוי", is_active: false });
      expect(await mainList(user.householdId)).toBe(user.listId);
    });
  });

  describe("who may change them", () => {
    it("the app no longer writes lists, or a scanner's list, directly", async () => {
      const user = await createUser();
      expect(await attempt(user, `INSERT INTO public.lists (household_id, name) VALUES ($1, 'x')`, [user.householdId])).toBe("42501");
      expect(await attempt(user, `UPDATE public.lists SET name = 'x' WHERE id = $1`, [user.listId])).toBe("42501");
      expect(await attempt(user, `UPDATE public.lists SET archived_at = now() WHERE id = $1`, [user.listId])).toBe("42501");
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      const { id } = await deviceRow(device);
      expect(await attempt(user, `UPDATE public.devices SET target_list_id = $2 WHERE id = $1`, [id, user.listId])).toBe("42501");
      // Naming the scanner is still a plain update.
      expect(await attempt(user, `UPDATE public.devices SET name = 'מטבח' WHERE id = $1`, [id])).toBe("ok");
    });

    it("a viewer changes no list", async () => {
      const owner = await createUser();
      await setPlan(owner.householdId, "plus");
      const second = await createList(owner, "פארם");
      const viewer = await createUser();
      await joinHousehold(viewer.id, owner.householdId, "viewer");
      for (const [sql, params] of [
        [`SELECT public.create_list($1, 'x')`, [owner.householdId]],
        [`SELECT public.rename_list($1, 'x')`, [second]],
        [`SELECT public.set_active_list($1)`, [second]],
        [`SELECT public.archive_list($1)`, [second]],
      ] as const) {
        expect(await attempt(viewer, sql, [...params])).toBe("42501");
      }
    });

    it("a member may, as an owner may", async () => {
      const owner = await createUser();
      await setPlan(owner.householdId, "plus");
      const member = await createUser();
      await joinHousehold(member.id, owner.householdId, "member");
      const id = (await call<{ id: string }>(member, `SELECT public.create_list($1, 'של השותף') AS id`, [owner.householdId]))!.id;
      expect(await attempt(member, `SELECT public.rename_list($1, 'משותף')`, [id])).toBe("ok");
    });

    it("another household's list is out of reach, whatever its id", async () => {
      const user = await createUser();
      const stranger = await createUser();
      for (const sql of [
        `SELECT public.rename_list($1, 'שלי')`,
        `SELECT public.set_active_list($1)`,
        `SELECT public.archive_list($1)`,
        `SELECT public.restore_list($1)`,
      ]) {
        expect(await attempt(stranger, sql, [user.listId])).toBe("42501");
      }
      expect(await attempt(stranger, `SELECT public.create_list($1, 'x')`, [user.householdId])).toBe("42501");
    });

    it("names are tidied, and kept to 1-40 characters", async () => {
      const user = await createUser();
      await call(user, `SELECT public.rename_list($1, $2)`, [user.listId, "  קניות   לשבת "]);
      expect((await openLists(user.householdId))[0]!.name).toBe("קניות לשבת");
      expect(await attempt(user, `SELECT public.rename_list($1, '   ')`, [user.listId])).toBe("22023");
      expect(await attempt(user, `SELECT public.rename_list($1, $2)`, [user.listId, "א".repeat(41)])).toBe("22023");
    });

    it("nobody signed out, and no helper, can be called from the app", async () => {
      const user = await createUser();
      for (const fn of [
        `public.create_list($1, 'x')`,
        `public.archive_list($1)`,
        `public.set_device_list($1, NULL)`,
      ]) {
        await expect(asUser(null, (q) => q(`SELECT ${fn}`, [user.householdId]))).rejects.toThrow(/permission denied/);
      }
      for (const fn of [
        `public.assert_can_change_lists($1)`,
        `public.assert_room_for_list($1)`,
        `public.clean_list_name($1::text)`,
      ]) {
        await expect(asUser(user.id, (q) => q(`SELECT ${fn}`, [user.householdId]))).rejects.toThrow(/permission denied/);
      }
    });
  });

  describe("the main list, and a scanner's own", () => {
    it("a paired scanner follows the main list, wherever it moves", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      expect((await deviceRow(device)).target_list_id).toBeNull();
      expect(await scanLandsIn(device)).toBe(user.listId);

      const pharmacy = await createList(user, "פארם");
      await call(user, `SELECT public.set_active_list($1)`, [pharmacy]);
      expect(await mainList(user.householdId)).toBe(pharmacy);
      expect(await scanLandsIn(device)).toBe(pharmacy);
    });

    it("a scanner may fill a list of its own, and go back to following the main one", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      const { id } = await deviceRow(device);
      const bathroom = await createList(user, "אמבטיה");

      await call(user, `SELECT public.set_device_list($1, $2)`, [id, bathroom]);
      expect(await scanLandsIn(device)).toBe(bathroom);
      await call(user, `SELECT public.set_device_list($1, NULL)`, [id]);
      expect(await scanLandsIn(device)).toBe(user.listId);
    });

    it("a scanner cannot be sent to another household's list, or an archived one", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const stranger = await createUser();
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      const { id } = await deviceRow(device);
      expect(await attempt(user, `SELECT public.set_device_list($1, $2)`, [id, stranger.listId])).toBe("22023");

      const old = await createList(user, "ישנה");
      await call(user, `SELECT public.archive_list($1)`, [old]);
      expect(await attempt(user, `SELECT public.set_device_list($1, $2)`, [id, old])).toBe("22023");
      // Nor anyone else's scanner, to their own list.
      expect(await attempt(stranger, `SELECT public.set_device_list($1, $2)`, [id, stranger.listId])).toBe("42501");
    });

    it("an archived list cannot become the main list", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const old = await createList(user, "ישנה");
      await call(user, `SELECT public.archive_list($1)`, [old]);
      expect(await attempt(user, `SELECT public.set_active_list($1)`, [old])).toBe("22023");
    });
  });

  describe("archiving and bringing back", () => {
    it("the last open list stays", async () => {
      const user = await createUser();
      expect(await attempt(user, `SELECT public.archive_list($1)`, [user.listId])).toBe("last_list");
    });

    it("two archived at once still leave one open", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const second = await createList(user, "שנייה");
      const results = await Promise.all([
        attempt(user, `SELECT public.archive_list($1)`, [user.listId]),
        attempt(user, `SELECT public.archive_list($1)`, [second]),
      ]);
      expect(results.sort()).toEqual(["last_list", "ok"]);
      const open = await openLists(user.householdId);
      expect(open).toHaveLength(1);
      expect(open[0]!.is_active).toBe(true);
    });

    it("archiving the main list hands it to the oldest open list; scanners on an archived list follow the main one", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      expect(await scanLandsIn(device)).toBe(user.listId);
      const b = await createList(user, "ב");
      const c = await createList(user, "ג");
      const { id } = await deviceRow(device);
      await call(user, `SELECT public.set_device_list($1, $2)`, [id, c]);

      await call(user, `SELECT public.archive_list($1)`, [user.listId]);
      expect(await mainList(user.householdId)).toBe(b);
      await call(user, `SELECT public.archive_list($1)`, [c]);
      expect((await deviceRow(device)).target_list_id).toBeNull();
      expect(await scanLandsIn(device)).toBe(b);

      // Archived is not deleted: what was on the first list is still there.
      const kept = await db().query(`SELECT count(*)::int AS n FROM public.list_items WHERE list_id = $1`, [user.listId]);
      expect(kept.rows[0].n).toBe(1);
    });

    it("bringing a list back needs room in the plan", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const second = await createList(user, "שנייה");
      await call(user, `SELECT public.archive_list($1)`, [second]);
      await setPlan(user.householdId, "free");
      expect(await attempt(user, `SELECT public.restore_list($1)`, [second])).toBe("plan_limit");
      await setPlan(user.householdId, "plus");
      expect(await attempt(user, `SELECT public.restore_list($1)`, [second])).toBe("ok");
      expect(await openLists(user.householdId)).toHaveLength(2);
    });
  });

  describe("when Plus ends", () => {
    it("every open list stays and keeps filling; only another new one is refused", async () => {
      const user = await createUser();
      await setPlan(user.householdId, "plus");
      const device = new FakeDevice();
      await pairWithCard(device, user.id);
      const { id } = await deviceRow(device);
      const b = await createList(user, "ב");
      const c = await createList(user, "ג");
      await call(user, `SELECT public.set_device_list($1, $2)`, [id, c]);
      await setPlan(user.householdId, "plus", new Date(Date.now() - 1000));

      expect(await openLists(user.householdId)).toHaveLength(3);
      expect(await scanLandsIn(device)).toBe(c);
      expect(await attempt(user, `SELECT public.rename_list($1, 'ב2')`, [b])).toBe("ok");
      expect(await attempt(user, `SELECT public.set_active_list($1)`, [b])).toBe("ok");
      expect(await attempt(user, `SELECT public.create_list($1, 'ד')`, [user.householdId])).toBe("plan_limit");
      // Tidying up is always allowed.
      expect(await attempt(user, `SELECT public.archive_list($1)`, [c])).toBe("ok");
    });
  });
});
