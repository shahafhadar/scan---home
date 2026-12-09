// @vitest-environment node
/**
 * Accounts and sessions, enforced by the database (20261209000001_auth_hardening).
 * Each case is tried both ways: what must work, and what must not.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "./db";
import { TEST_DATABASE_URL, asUser, commitAsUser, createUser, newSession, setupTestDb, teardownTestDb } from "./testing";

const listsSeenBy = async (userId: string, session?: string | null) =>
  (await asUser(userId, (q) => q(`SELECT id FROM public.lists`), { session })).length;

const sessionsOf = async (userId: string) =>
  Number((await db().query(`SELECT count(*) AS n FROM auth.sessions WHERE user_id = $1`, [userId])).rows[0].n);

const eventsOf = async (userId: string, event: string) =>
  (await db().query(`SELECT meta FROM public.security_events WHERE user_id = $1 AND event = $2`, [userId, event])).rows;

/** Runs check_request() as PostgREST would before a request, with these claims. */
const preRequest = async (claims: Record<string, unknown>, role = "authenticated") => {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await client.query(`SELECT public.check_request()`);
    return "allowed";
  } catch (error) {
    return (error as { code?: string }).code === "42501" ? "refused" : `error: ${(error as Error).message}`;
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
};

describe.skipIf(!TEST_DATABASE_URL)("accounts and sessions", () => {
  beforeAll(() => setupTestDb("auth"), 60_000);
  afterAll(() => teardownTestDb());

  describe("a session that has ended stops working at once", () => {
    it("a live session reads its household's data", async () => {
      const user = await createUser();
      expect(await listsSeenBy(user.id, user.sessionId)).toBe(1);
    });

    it("after signing out (the session row is gone) the same token reads nothing", async () => {
      const user = await createUser();
      await db().query(`DELETE FROM auth.sessions WHERE id = $1`, [user.sessionId]);
      expect(await listsSeenBy(user.id, user.sessionId)).toBe(0);
    });

    it("a token that names no session reads nothing", async () => {
      const user = await createUser();
      expect(await listsSeenBy(user.id, null)).toBe(0);
    });

    it("a session past its end time reads nothing", async () => {
      const user = await createUser();
      await db().query(`UPDATE auth.sessions SET not_after = now() - interval '1 minute' WHERE id = $1`, [user.sessionId]);
      expect(await listsSeenBy(user.id, user.sessionId)).toBe(0);
    });

    it("a session cannot be borrowed: another person's session id does not count", async () => {
      const user = await createUser();
      const other = await createUser();
      expect(await listsSeenBy(user.id, other.sessionId)).toBe(0);
    });

    it("signing out on one device leaves the others signed in", async () => {
      const user = await createUser();
      const phone = await newSession(user.id);
      await db().query(`DELETE FROM auth.sessions WHERE id = $1`, [user.sessionId]);
      expect(await listsSeenBy(user.id, user.sessionId)).toBe(0);
      expect(await listsSeenBy(user.id, phone)).toBe(1);
    });

    it("signing out everywhere ends every device", async () => {
      const user = await createUser();
      const phone = await newSession(user.id);
      await db().query(`DELETE FROM auth.sessions WHERE user_id = $1`, [user.id]);
      expect(await listsSeenBy(user.id, user.sessionId)).toBe(0);
      expect(await listsSeenBy(user.id, phone)).toBe(0);
    });
  });

  describe("the check before every API request", () => {
    it("lets an active account with a live session through", async () => {
      const user = await createUser();
      expect(await preRequest({ sub: user.id, role: "authenticated", session_id: user.sessionId })).toBe("allowed");
    });

    it("refuses a session that has ended", async () => {
      const user = await createUser();
      await db().query(`DELETE FROM auth.sessions WHERE id = $1`, [user.sessionId]);
      expect(await preRequest({ sub: user.id, role: "authenticated", session_id: user.sessionId })).toBe("refused");
    });

    it("refuses a suspended account before any RPC can run", async () => {
      const user = await createUser();
      const session = await newSession(user.id);
      await db().query(`UPDATE public.profiles SET status = 'suspended' WHERE user_id = $1`, [user.id]);
      expect(await preRequest({ sub: user.id, role: "authenticated", session_id: session })).toBe("refused");
    });

    it("lets anonymous and service calls through untouched", async () => {
      expect(await preRequest({ role: "anon" }, "anon")).toBe("allowed");
      expect(await preRequest({ role: "service_role" }, "anon")).toBe("allowed");
    });
  });

  describe("suspension", () => {
    it("ends every session, cuts off all data, and says so in the trail", async () => {
      const user = await createUser();
      await newSession(user.id);
      expect(await sessionsOf(user.id)).toBe(2);

      await db().query(`SELECT public.set_account_status($1, 'suspended')`, [user.id]);
      expect(await sessionsOf(user.id)).toBe(0);
      expect(await listsSeenBy(user.id)).toBe(0);
      expect((await eventsOf(user.id, "account_status_changed"))[0].meta).toMatchObject({ status: "suspended", sessions_ended: 2 });
    });

    it("cuts off data even for a session that somehow survives", async () => {
      const user = await createUser();
      await db().query(`UPDATE public.profiles SET status = 'suspended' WHERE user_id = $1`, [user.id]);
      expect(await listsSeenBy(user.id, user.sessionId)).toBe(0);
      expect(
        await asUser(user.id, async (q) => (await q<{ r: string | null }>(`SELECT public.my_role_in($1) AS r`, [user.householdId]))[0]!.r),
      ).toBeNull();
    });

    it("restoring lets the person sign in again, without bringing old sessions back", async () => {
      const user = await createUser();
      await db().query(`SELECT public.set_account_status($1, 'suspended')`, [user.id]);
      await db().query(`SELECT public.set_account_status($1, 'active')`, [user.id]);
      expect(await sessionsOf(user.id)).toBe(0);
      const fresh = await newSession(user.id);
      expect(await listsSeenBy(user.id, fresh)).toBe(1);
    });

    it("cannot be done by the person themselves", async () => {
      const user = await createUser();
      await expect(asUser(user.id, (q) => q(`SELECT public.set_account_status($1, 'active')`, [user.id]))).rejects.toThrow(
        /permission denied/,
      );
      await expect(asUser(user.id, (q) => q(`SELECT public.revoke_user_sessions($1)`, [user.id]))).rejects.toThrow(
        /permission denied/,
      );
    });
  });

  describe("deleting one's own account", () => {
    it("ends the sessions on every device, not only this one", async () => {
      const user = await createUser();
      await newSession(user.id);
      await commitAsUser(user.id, (q) => q(`SELECT public.delete_my_account()`), { session: user.sessionId });
      expect(await sessionsOf(user.id)).toBe(0);
      expect(await listsSeenBy(user.id)).toBe(0);
    });
  });

  describe("the token hook (no token for an inactive account)", () => {
    const hook = async (userId: string) => {
      const client = await db().connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL ROLE supabase_auth_admin");
        const event = { user_id: userId, claims: { sub: userId, role: "authenticated" }, authentication_method: "otp" };
        return (await client.query(`SELECT public.custom_access_token_hook($1) AS r`, [JSON.stringify(event)])).rows[0].r;
      } finally {
        await client.query("ROLLBACK");
        client.release();
      }
    };

    it("issues the token unchanged for an active account", async () => {
      const user = await createUser();
      expect(await hook(user.id)).toMatchObject({ user_id: user.id, claims: { sub: user.id } });
    });

    it("refuses a suspended, disabled or deleted account", async () => {
      for (const status of ["suspended", "disabled", "deleted"]) {
        const user = await createUser();
        await db().query(`UPDATE public.profiles SET status = $2 WHERE user_id = $1`, [user.id, status]);
        expect(await hook(user.id)).toMatchObject({ error: { http_code: 403 } });
      }
    });

    it("lets an account without a profile row through (the data checks still hold)", async () => {
      const user = await createUser();
      await db().query(`DELETE FROM public.profiles WHERE user_id = $1`, [user.id]);
      expect(await hook(user.id)).not.toHaveProperty("error");
      expect(await listsSeenBy(user.id)).toBe(0);
    });

    it("cannot be called by a signed-in person", async () => {
      const user = await createUser();
      await expect(
        asUser(user.id, (q) => q(`SELECT public.custom_access_token_hook($1)`, [JSON.stringify({ user_id: user.id })])),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe("household invites bind to a confirmed e-mail", () => {
    const invite = async (owner: { id: string; householdId: string }, email: string) =>
      (
        await commitAsUser(owner.id, (q) =>
          q<{ token: string }>(`SELECT public.create_household_invite($1, $2, 'member') AS token`, [owner.householdId, email]),
        )
      )[0]!.token;
    const accept = async (userId: string, token: string) =>
      (await commitAsUser(userId, (q) => q<{ r: { ok: boolean; error?: string } }>(`SELECT public.accept_household_invite($1) AS r`, [token])))[0]!.r;

    it("the person it was sent to can join", async () => {
      const owner = await createUser();
      const guest = await createUser();
      expect(await accept(guest.id, await invite(owner, `${guest.id}@example.test`))).toMatchObject({ ok: true });
    });

    it("a phone-only account cannot take an invite meant for an e-mail", async () => {
      const owner = await createUser();
      const phoneOnly = await createUser({ phone: "+972501230001" });
      const result = await accept(phoneOnly.id, await invite(owner, "someone@example.test"));
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/מייל/);
    });

    it("an unconfirmed e-mail does not count", async () => {
      const owner = await createUser();
      const guest = await createUser();
      await db().query(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1`, [guest.id]);
      expect(await accept(guest.id, await invite(owner, `${guest.id}@example.test`))).toMatchObject({ ok: false });
    });

    it("someone else's address is refused", async () => {
      const owner = await createUser();
      const guest = await createUser();
      expect(await accept(guest.id, await invite(owner, "other@example.test"))).toMatchObject({ ok: false });
    });
  });

  describe("changes to an e-mail or phone are recorded", () => {
    it("records which changed, never the values", async () => {
      const user = await createUser();
      await db().query(`UPDATE auth.users SET email = 'changed@example.test' WHERE id = $1`, [user.id]);
      await db().query(`UPDATE auth.users SET phone = '+972501239999' WHERE id = $1`, [user.id]);
      expect(await eventsOf(user.id, "email_changed")).toEqual([{ meta: { had_one: true } }]);
      expect(await eventsOf(user.id, "phone_changed")).toEqual([{ meta: { had_one: false } }]);
      const trail = JSON.stringify((await db().query(`SELECT * FROM public.security_events WHERE user_id = $1`, [user.id])).rows);
      expect(trail).not.toContain("changed@example.test");
      expect(trail).not.toContain("501239999");
    });

    it("records nothing when neither changed", async () => {
      const user = await createUser();
      await db().query(`UPDATE auth.users SET created_at = created_at WHERE id = $1`, [user.id]);
      expect(await eventsOf(user.id, "email_changed")).toEqual([]);
    });
  });

  describe("the shopping-list text allowance", () => {
    it("can no longer be refunded by the person it limits", async () => {
      const user = await createUser();
      await expect(asUser(user.id, (q) => q(`SELECT public.release_sms_send()`))).rejects.toThrow(/does not exist/);
      await expect(asUser(user.id, (q) => q(`SELECT public.refund_sms_send($1)`, [user.id]))).rejects.toThrow(/permission denied/);
    });

    it("is refunded by the server for a send it just reserved, and only that", async () => {
      const user = await createUser();
      await commitAsUser(user.id, (q) => q(`SELECT public.reserve_sms_send()`));
      expect((await db().query(`SELECT public.refund_sms_send($1) AS r`, [user.id])).rows[0].r).toBe(true);
      // Nothing left to refund: a second call gives nothing back.
      expect((await db().query(`SELECT public.refund_sms_send($1) AS r`, [user.id])).rows[0].r).toBe(false);
      // A send from long ago is not refundable.
      await db().query(`INSERT INTO public.sms_sends (user_id, sent_at) VALUES ($1, now() - interval '1 hour')`, [user.id]);
      expect((await db().query(`SELECT public.refund_sms_send($1) AS r`, [user.id])).rows[0].r).toBe(false);
    });
  });
});
