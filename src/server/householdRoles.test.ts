// @vitest-environment node
/**
 * Households and roles (20261210000001_household_roles), each rule both ways.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "./db";
import {
  FakeDevice,
  TEST_DATABASE_URL,
  asUser,
  commitAsUser,
  createUser,
  pairWithCard,
  setupTestDb,
  teardownTestDb,
} from "./testing";

type User = Awaited<ReturnType<typeof createUser>>;
type Role = "owner" | "member" | "viewer";

const invite = async (owner: User, email: string, role: Role = "member") =>
  (
    await commitAsUser(owner.id, (q) =>
      q<{ token: string }>(`SELECT public.create_household_invite($1, $2, $3) AS token`, [owner.householdId, email, role]),
    )
  )[0]!.token;

const accept = async (user: User, token: string) =>
  (await commitAsUser(user.id, (q) => q<{ r: Record<string, unknown> }>(`SELECT public.accept_household_invite($1) AS r`, [token])))[0]!.r;

/** Puts `guest` into `owner`'s household with this role, the way the app does. */
const join = async (owner: User, guest: User, role: Role) => accept(guest, await invite(owner, `${guest.id}@example.test`, role));

const currentOf = async (user: User) =>
  (await asUser(user.id, (q) => q<{ h: string | null }>(`SELECT public.my_current_household() AS h`)))[0]!.h;

const roleIn = async (household: string, user: User) =>
  (await db().query(`SELECT role FROM public.household_members WHERE household_id = $1 AND user_id = $2`, [household, user.id])).rows[0]
    ?.role;

/** What a write as this person did: rows changed, or the error code. */
const tryWrite = async (user: User, sql: string, params: unknown[] = []): Promise<number | string> => {
  try {
    return await commitAsUser(user.id, async (q) => (await q(`${sql} RETURNING 1`, params)).length);
  } catch (error) {
    return (error as { code?: string }).code ?? "error";
  }
};

describe.skipIf(!TEST_DATABASE_URL)("households and roles", () => {
  beforeAll(() => setupTestDb("roles"), 60_000);
  afterAll(() => teardownTestDb());

  describe("one household at a time", () => {
    it("someone with one household works in it", async () => {
      const user = await createUser();
      expect(await currentOf(user)).toBe(user.householdId);
    });

    it("accepting an invite makes the joined household the current one", async () => {
      const owner = await createUser();
      const guest = await createUser();
      expect(await join(owner, guest, "member")).toMatchObject({ ok: true });
      expect(await currentOf(guest)).toBe(owner.householdId);
    });

    it("the person can switch back, but not into a household they are not in", async () => {
      const owner = await createUser();
      const guest = await createUser();
      await join(owner, guest, "member");
      await commitAsUser(guest.id, (q) => q(`SELECT public.set_current_household($1)`, [guest.householdId]));
      expect(await currentOf(guest)).toBe(guest.householdId);

      const stranger = await createUser();
      await expect(
        commitAsUser(guest.id, (q) => q(`SELECT public.set_current_household($1)`, [stranger.householdId])),
      ).rejects.toMatchObject({ code: "42501" });
      expect(await currentOf(guest)).toBe(guest.householdId);
    });

    it("without a choice, the pick is stable: a household they own comes first", async () => {
      const owner = await createUser();
      const guest = await createUser();
      await join(owner, guest, "member");
      await db().query(`UPDATE public.profiles SET current_household_id = NULL WHERE user_id = $1`, [guest.id]);
      for (let i = 0; i < 3; i++) expect(await currentOf(guest)).toBe(guest.householdId);
    });

    it("leaving the current household falls back to another, and forgets the choice", async () => {
      const owner = await createUser();
      const guest = await createUser();
      await join(owner, guest, "member");
      await commitAsUser(guest.id, (q) => q(`SELECT public.leave_household($1)`, [owner.householdId]));
      expect(await currentOf(guest)).toBe(guest.householdId);
      const chosen = (await db().query(`SELECT current_household_id FROM public.profiles WHERE user_id = $1`, [guest.id])).rows[0];
      expect(chosen.current_household_id).toBeNull();
    });

    it("naming a product goes to the current household, not an arbitrary one", async () => {
      const owner = await createUser();
      const guest = await createUser();
      await join(owner, guest, "member");
      await commitAsUser(guest.id, (q) => q(`SELECT public.identify_product('7290000000001', 'בשביל הבית המשותף')`));
      const names = await db().query(`SELECT household_id FROM public.household_products WHERE barcode = '7290000000001'`);
      expect(names.rows.map((r) => r.household_id)).toEqual([owner.householdId]);
    });
  });

  describe("a viewer only views", () => {
    const setup = async () => {
      const owner = await createUser();
      const viewer = await createUser();
      const member = await createUser();
      await join(owner, viewer, "viewer");
      await join(owner, member, "member");
      const item = (
        await db().query<{ id: string }>(
          `INSERT INTO public.list_items (list_id, name) VALUES ($1, 'חלב') RETURNING id`,
          [owner.listId],
        )
      ).rows[0]!.id;
      return { owner, viewer, member, item };
    };

    it("a viewer reads the list", async () => {
      const { owner, viewer } = await setup();
      const items = await asUser(viewer.id, (q) => q(`SELECT name FROM public.list_items WHERE list_id = $1`, [owner.listId]));
      expect(items).toEqual([{ name: "חלב" }]);
    });

    it("a viewer cannot add, change or remove items", async () => {
      const { owner, viewer, item } = await setup();
      expect(await tryWrite(viewer, `INSERT INTO public.list_items (list_id, name) VALUES ($1, 'x')`, [owner.listId])).toBe("42501");
      expect(await tryWrite(viewer, `UPDATE public.list_items SET quantity = 9 WHERE id = $1`, [item])).toBe(0);
      expect(await tryWrite(viewer, `UPDATE public.list_items SET status = 'purchased' WHERE id = $1`, [item])).toBe(0);
    });

    it("a member and the owner can", async () => {
      const { owner, member, item } = await setup();
      expect(await tryWrite(member, `INSERT INTO public.list_items (list_id, name) VALUES ($1, 'לחם')`, [owner.listId])).toBe(1);
      expect(await tryWrite(member, `UPDATE public.list_items SET quantity = 2 WHERE id = $1`, [item])).toBe(1);
      expect(await tryWrite(owner, `UPDATE public.list_items SET quantity = 3 WHERE id = $1`, [item])).toBe(1);
    });

    it("a viewer cannot name products or rename the household", async () => {
      const { owner, viewer } = await setup();
      await expect(
        commitAsUser(viewer.id, (q) => q(`SELECT public.identify_product('7290000000002', 'x')`)),
      ).rejects.toMatchObject({ code: "42501" });
      expect(await tryWrite(viewer, `UPDATE public.households SET name = 'שלי' WHERE id = $1`, [owner.householdId])).toBe(0);
      expect(await tryWrite(viewer, `INSERT INTO public.household_products (household_id, barcode, name) VALUES ($1, '1', 'x')`, [owner.householdId])).toBe(
        "42501",
      );
    });

    it("a member can rename the household", async () => {
      const { owner, member } = await setup();
      expect(await tryWrite(member, `UPDATE public.households SET name = 'הבית' WHERE id = $1`, [owner.householdId])).toBe(1);
    });

    it("a viewer cannot add a scanner to the household", async () => {
      const { viewer } = await setup();
      const device = new FakeDevice();
      await expect(pairWithCard(device, viewer.id)).rejects.toThrow(/הרשאה/);
    });
  });

  describe("invites", () => {
    it("only owners see the pending tokens", async () => {
      const owner = await createUser();
      const member = await createUser();
      await join(owner, member, "member");
      await invite(owner, "someone@example.test");
      const pending = `SELECT token FROM public.household_invites WHERE used_at IS NULL`;
      expect(await asUser(owner.id, (q) => q(pending))).toHaveLength(1);
      expect(await asUser(member.id, (q) => q(`SELECT token FROM public.household_invites`))).toHaveLength(0);
    });

    it("accepting never changes the role of someone already in the household", async () => {
      const owner = await createUser();
      const viewer = await createUser();
      await join(owner, viewer, "viewer");
      // A token for a member seat, addressed to the viewer: not a way up.
      const result = await accept(viewer, await invite(owner, `${viewer.id}@example.test`, "member"));
      expect(result).toMatchObject({ ok: true, already: true });
      expect(await roleIn(owner.householdId, viewer)).toBe("viewer");
    });

    it("the last owner cannot be demoted by accepting an invite to their own household", async () => {
      const owner = await createUser();
      const second = await createUser();
      await join(owner, second, "member");
      await commitAsUser(owner.id, (q) => q(`SELECT public.set_member_role($1, $2, 'owner')`, [owner.householdId, second.id]));
      // The other owner invites the first one's address as a viewer.
      const token = (
        await commitAsUser(second.id, (q) =>
          q<{ token: string }>(`SELECT public.create_household_invite($1, $2, 'viewer') AS token`, [
            owner.householdId,
            `${owner.id}@example.test`,
          ]),
        )
      )[0]!.token;
      await accept(owner, token);
      expect(await roleIn(owner.householdId, owner)).toBe("owner");
    });

    it("roles still change the proper way: an owner sets them", async () => {
      const owner = await createUser();
      const guest = await createUser();
      await join(owner, guest, "viewer");
      await commitAsUser(owner.id, (q) => q(`SELECT public.set_member_role($1, $2, 'member')`, [owner.householdId, guest.id]));
      expect(await roleIn(owner.householdId, guest)).toBe("member");
    });
  });

  describe("a scan can only go to a list of its own household", () => {
    it("a person cannot point their scanner at another household's list", async () => {
      const owner = await createUser();
      const victim = await createUser();
      const device = new FakeDevice();
      await pairWithCard(device, owner.id);
      const id = (await db().query(`SELECT id FROM public.devices WHERE serial = $1`, [device.serial])).rows[0].id;
      // The scanner's list is set only through set_device_list (20261214000002_multiple_lists).
      const setList = async (list: string) => {
        try {
          await commitAsUser(owner.id, (q) => q(`SELECT public.set_device_list($1, $2)`, [id, list]));
          return "ok";
        } catch (error) {
          return (error as { code?: string }).code;
        }
      };
      expect(await setList(victim.listId)).toBe("22023");
      expect(await setList(owner.listId)).toBe("ok");
      // And the database refuses it even past that function.
      await expect(
        db().query(`UPDATE public.devices SET target_list_id = $2 WHERE id = $1`, [id, victim.listId]),
      ).rejects.toMatchObject({ code: "23514" });
    });

    it("nor a product name", async () => {
      const owner = await createUser();
      const victim = await createUser();
      expect(
        await tryWrite(
          owner,
          `INSERT INTO public.household_products (household_id, barcode, name, target_list_id) VALUES ($1, '9', 'x', $2)`,
          [owner.householdId, victim.listId],
        ),
      ).toBe("23514");
    });
  });

  describe("smaller holes", () => {
    it("who added an item is the person who did, whatever they claim", async () => {
      const user = await createUser();
      const other = await createUser();
      await commitAsUser(user.id, (q) =>
        q(`INSERT INTO public.list_items (list_id, name, added_by_user_id) VALUES ($1, 'x', $2)`, [user.listId, other.id]),
      );
      const row = (await db().query(`SELECT added_by_user_id FROM public.list_items WHERE list_id = $1`, [user.listId])).rows[0];
      expect(row.added_by_user_id).toBe(user.id);
    });

    it("a list cannot be moved to another household", async () => {
      const user = await createUser();
      const other = await createUser();
      expect(await tryWrite(user, `UPDATE public.lists SET household_id = $2 WHERE id = $1`, [user.listId, other.householdId])).toBe(
        "42501",
      );
      // Renaming goes through rename_list (20261214000002_multiple_lists).
      await commitAsUser(user.id, (q) => q(`SELECT public.rename_list($1, 'קניות')`, [user.listId]));
      expect((await db().query(`SELECT name FROM public.lists WHERE id = $1`, [user.listId])).rows[0].name).toBe("קניות");
    });

    it("helpers that reveal household details need a signed-in person", async () => {
      const user = await createUser();
      for (const fn of ["owner_count", "is_household_owner", "my_role_in"]) {
        await expect(asUser(null, (q) => q(`SELECT public.${fn}($1)`, [user.householdId]))).rejects.toThrow(/permission denied/);
      }
      await expect(asUser(user.id, (q) => q(`SELECT public.owner_count($1)`, [user.householdId]))).rejects.toThrow(/permission denied/);
    });
  });
});
