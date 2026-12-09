import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { checkSession } from "@/server/freshSession";
import { recordSecurityEvent } from "@/server/securityLog";

/**
 * Adds or changes the e-mail an account signs in with. A recent sign-in is
 * required first. Supabase then sends a confirmation link to the new address
 * and -- with "Secure email change" on, as it must be -- to the current one
 * too; nothing changes until those are followed.
 *
 * The answer is the same whether or not the address belongs to someone else:
 * this must not be a way to find out who has an account.
 */
export const dynamic = "force-dynamic";

const body = z.object({ email: z.string().trim().toLowerCase().email().max(254) });

export async function POST(request: Request) {
  const supabase = await supabaseServer();
  if (!supabase) return Response.json({ error: "not_set_up" }, { status: 503 });

  const session = await checkSession(supabase);
  if (!session) return Response.json({ error: "signed_out" }, { status: 401 });
  if (!session.fresh) {
    await recordSecurityEvent("identity_change_refused_reauth", { userId: session.user.id, meta: { kind: "email" } });
    return Response.json({ error: "reauth_required" }, { status: 401 });
  }

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid_email" }, { status: 400 });
  const email = parsed.data.email;
  if (email === session.user.email?.toLowerCase()) return Response.json({ error: "same_email" }, { status: 400 });

  const origin = new URL(request.url).origin;
  const { error } = await supabase.auth.updateUser({ email }, { emailRedirectTo: `${origin}/auth/callback` });
  if (error) {
    if (error.status === 429) return Response.json({ error: "limited" }, { status: 429 });
    // Taken by another account: say nothing different, only record it.
    if (error.code === "email_exists" || /already (been )?registered/i.test(error.message)) {
      await recordSecurityEvent("identity_change_conflict", { userId: session.user.id, meta: { kind: "email" } });
      return Response.json({ ok: true, confirm_both: Boolean(session.user.email) });
    }
    return Response.json({ error: "failed" }, { status: 502 });
  }
  await recordSecurityEvent("identity_change_requested", { userId: session.user.id, meta: { kind: "email" } });
  return Response.json({ ok: true, confirm_both: Boolean(session.user.email) });
}
