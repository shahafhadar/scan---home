import { supabaseServer } from "@/lib/supabase/server";
import { checkSession } from "@/server/freshSession";
import { recordSecurityEvent } from "@/server/securityLog";

/**
 * "Close my account": marks the signed-in person's account deleted (a soft
 * delete -- delete_my_account in the database), which also ends every one of
 * its sessions, on every device. Because it is destructive it needs this
 * session to have signed in recently, not just to be valid, so a left-open or
 * borrowed session cannot close the account.
 */
export const dynamic = "force-dynamic";

export async function POST() {
  const supabase = await supabaseServer();
  if (!supabase) return Response.json({ error: "not_set_up" }, { status: 503 });

  const session = await checkSession(supabase);
  if (!session) return Response.json({ error: "signed_out" }, { status: 401 });

  if (!session.fresh) {
    await recordSecurityEvent("account_delete_refused_reauth", { userId: session.user.id });
    return Response.json({ error: "reauth_required" }, { status: 401 });
  }

  const { error } = await supabase.rpc("delete_my_account");
  if (error) return Response.json({ error: "failed" }, { status: 500 });

  await recordSecurityEvent("account_deleted", { userId: session.user.id });
  // The database has already ended every session; this clears the cookies.
  await supabase.auth.signOut({ scope: "local" });
  return Response.json({ ok: true });
}
