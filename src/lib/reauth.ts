/**
 * Sensitive actions -- deleting the account, changing the e-mail or phone it
 * signs in with -- need a recent sign-in, not merely a valid session: a
 * session someone walked away from, or a borrowed device, must not be enough.
 *
 * "Recent" is about *this* session. Supabase writes into every access token
 * how and when the session proved who it is (the `amr` claim: one entry per
 * method, with a unix timestamp). That stays fixed as the token is refreshed,
 * so a session signed in two days ago reads as two days old however fresh its
 * token is. The user's last_sign_in_at, which this used to read, is the last
 * sign-in on *any* device -- one new sign-in anywhere made every old session
 * look fresh.
 */
export const REAUTH_MAX_AGE_MS = 10 * 60 * 1000;

/** The payload of a JWT, or null when it is not one. Does not verify it. */
const payloadOf = (token: string): Record<string, unknown> | null => {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * When this session last proved who it is, in ms: the newest `amr`
 * timestamp in its access token. Null when the token carries none. Read only
 * from a token the server has already verified (supabase.auth.getUser()).
 */
export const sessionAuthTime = (accessToken: string | null | undefined): number | null => {
  if (!accessToken) return null;
  const amr = payloadOf(accessToken)?.amr;
  if (!Array.isArray(amr)) return null;
  const stamps = amr
    .map((entry) => (entry && typeof entry === "object" ? (entry as { timestamp?: unknown }).timestamp : undefined))
    .filter((stamp): stamp is number => typeof stamp === "number" && Number.isFinite(stamp));
  return stamps.length > 0 ? Math.max(...stamps) * 1000 : null;
};

/** The subject (user id) a token was issued to, or null. */
export const tokenSubject = (accessToken: string | null | undefined): string | null => {
  const sub = accessToken ? payloadOf(accessToken)?.sub : null;
  return typeof sub === "string" ? sub : null;
};

/** True when this session signed in recently enough for a sensitive action. Fails closed. */
export const isRecentAuth = (authTimeMs: number | null | undefined, now: number = Date.now()): boolean => {
  if (authTimeMs === null || authTimeMs === undefined || !Number.isFinite(authTimeMs)) return false;
  // A timestamp from the future is a broken clock or a forged token, not a fresh sign-in.
  if (authTimeMs > now + 60_000) return false;
  return now - authTimeMs <= REAUTH_MAX_AGE_MS;
};
