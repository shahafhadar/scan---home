import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { linkProblem } from "@/lib/authErrors";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Where links from Supabase's e-mails land: sign-in, and confirming a new
 * e-mail address.
 *
 * - nothing: the default sign-in e-mail (implicit flow) puts the session in
 *   the URL fragment (`#access_token=…`), which the server never sees;
 *   /auth/confirm reads it -- and will not let it replace another person's
 *   session without asking.
 * - `?token_hash=…&type=…`: a custom template's link (sign-in, or confirming
 *   a new e-mail address). Verified on the server.
 * - `?code=…`: a PKCE link, e.g. confirming an e-mail change started on the
 *   server. Works only in the browser that asked for it.
 * - `?error=…&error_code=…`: Supabase refused the link (expired, already used).
 *
 * On success the browser goes on to /auth/confirm, which sends the person on
 * to wherever they were headed before signing in.
 */
const to = (url: URL, path: string) => NextResponse.redirect(new URL(path, url.origin));

export async function GET(request: Request) {
  const url = new URL(request.url);
  const supabase = await supabaseServer();
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");
  const failed = url.searchParams.get("error") || url.searchParams.get("error_code");

  if (failed) {
    return to(url, `/login?error=${linkProblem({ error_code: url.searchParams.get("error_code"), error: failed })}`);
  }
  if (supabase && tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    return to(url, error ? `/login?error=${linkProblem(error)}` : "/auth/confirm");
  }
  if (supabase && code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return to(url, error ? `/login?error=${linkProblem(error)}` : "/auth/confirm");
  }
  if (!tokenHash && !code) return to(url, "/auth/confirm");
  return to(url, "/login?error=link");
}
