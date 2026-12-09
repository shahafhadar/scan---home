import type { SupabaseClient, User } from "@supabase/supabase-js";
import { isRecentAuth, sessionAuthTime, tokenSubject } from "@/lib/reauth";

export type SessionCheck = { user: User; fresh: boolean } | null;

/**
 * The signed-in person, and whether this session signed in recently enough
 * for a sensitive action. getUser() verifies the token with Supabase Auth
 * (and fails for a session that has ended); only then is the same token's
 * `amr` read, and only if it belongs to that same person.
 */
export const checkSession = async (supabase: SupabaseClient): Promise<SessionCheck> => {
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: session } = await supabase.auth.getSession();
  const token = session.session?.access_token;
  const fresh = tokenSubject(token) === data.user.id && isRecentAuth(sessionAuthTime(token));
  return { user: data.user, fresh };
};
