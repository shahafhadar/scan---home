import { redirect } from "next/navigation";
import { safeNext } from "@/lib/next";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * The signed-in person, or a redirect to the sign-in page. Null when Supabase
 * is not configured. `next` is where sign-in should bring them back to -- a
 * QR on a device card or an invite link must not dead-end at the home page.
 */
export const requireUser = async (next?: string) => {
  const supabase = await supabaseServer();
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    const back = safeNext(next);
    redirect(back === "/" ? "/login" : `/login?next=${encodeURIComponent(back)}`);
  }
  // A valid session is not enough: a suspended, disabled or deleted account has
  // no access, whatever code signed it in. RLS allows reading only one's own
  // profile row. A missing row (legacy) or a read error is treated as active,
  // so a glitch cannot lock everyone out; the database still gates the data.
  const { data: profile } = await supabase.from("profiles").select("status").eq("user_id", data.user.id).maybeSingle();
  if (profile && profile.status !== "active") redirect("/no-access");
  return data.user;
};
