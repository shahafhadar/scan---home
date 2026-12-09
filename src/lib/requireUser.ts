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
  // profile row. A missing row is not an active account (every account gets
  // one at sign-up, and the database already treats it as inactive). A read
  // error lets the page render -- the database still gates every row -- so a
  // glitch cannot lock everyone out.
  const { data: profile, error } = await supabase.from("profiles").select("status").eq("user_id", data.user.id).maybeSingle();
  if (!error && profile?.status !== "active") redirect("/no-access");
  return data.user;
};
