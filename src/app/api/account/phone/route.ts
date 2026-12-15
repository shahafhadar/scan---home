import { z } from "zod";
import { toE164 } from "@/lib/phone";
import { supabaseServer } from "@/lib/supabase/server";
import { checkSession } from "@/server/freshSession";
import { recordSecurityEvent } from "@/server/securityLog";

/**
 * Adds or changes the mobile number an account signs in with. A recent
 * sign-in is required first; Supabase then texts a code to the new number
 * (through /api/auth/send-sms and its budget), and the person confirms it in
 * the app (verifyOtp, type phone_change).
 *
 * The answer is the same whether or not the number belongs to someone else.
 */
export const dynamic = "force-dynamic";

const body = z.object({ phone: z.string().max(32) });

export async function POST(request: Request) {
  const supabase = await supabaseServer();
  if (!supabase) return Response.json({ error: "not_set_up" }, { status: 503 });

  const session = await checkSession(supabase);
  if (!session) return Response.json({ error: "signed_out" }, { status: 401 });
  if (!session.fresh) {
    await recordSecurityEvent("identity_change_refused_reauth", { userId: session.user.id, meta: { kind: "phone" } });
    return Response.json({ error: "reauth_required" }, { status: 401 });
  }

  const parsed = body.safeParse(await request.json().catch(() => null));
  const phone = parsed.success ? toE164(parsed.data.phone) : null;
  if (!phone) return Response.json({ error: "invalid_phone" }, { status: 400 });

  const { error } = await supabase.auth.updateUser({ phone });
  if (error) {
    if (error.status === 429) return Response.json({ error: "limited" }, { status: 429 });
    if (error.code === "phone_exists" || /already (been )?registered/i.test(error.message)) {
      await recordSecurityEvent("identity_change_conflict", { userId: session.user.id, meta: { kind: "phone" } });
      return Response.json({ ok: true, phone });
    }
    return Response.json({ error: "failed" }, { status: 502 });
  }
  await recordSecurityEvent("identity_change_requested", { userId: session.user.id, meta: { kind: "phone" } });
  return Response.json({ ok: true, phone });
}
