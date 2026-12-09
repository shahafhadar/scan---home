/**
 * What went wrong with a sign-in step, in terms the screens can act on.
 *
 * Supabase Auth reports errors with an HTTP status and (in recent versions)
 * a stable `code`; the message is English and may change, so it is the last
 * thing looked at. None of these reveal whether an account exists: "wrong or
 * expired" is the same answer for a mistyped code, a used one and an expired
 * one, and sending a code succeeds alike for known and new addresses.
 */
export type AuthProblem = "wrong-or-expired" | "limited" | "inactive" | "unavailable" | "captcha" | "network" | "failed";

type ErrorLike = { status?: number; code?: string; message?: string; name?: string } | null | undefined;

export const authProblem = (error: ErrorLike, step: "send" | "verify"): AuthProblem | null => {
  if (!error) return null;
  const code = error.code ?? "";
  const message = error.message ?? "";
  if (error.status === 429 || /^over_.*rate_limit$/.test(code)) return "limited";
  if (code === "captcha_failed" || /captcha/i.test(message)) return "captcha";
  if (code === "phone_provider_disabled" || code === "email_provider_disabled" || /unsupported phone provider/i.test(message)) {
    return "unavailable";
  }
  // The token hook refuses inactive accounts (403), and a banned user reads the same.
  if (code === "user_banned" || (error.status === 403 && /אינו פעיל|not active|banned/i.test(message))) return "inactive";
  if (error.name === "AuthRetryableFetchError" || error.status === 0) return "network";
  if (step === "verify") return "wrong-or-expired";
  return "failed";
};

export const AUTH_MESSAGES: Record<AuthProblem, string> = {
  "wrong-or-expired": "הקוד שגוי, כבר נוצל, או שפג תוקפו. אפשר לנסות שוב או לבקש קוד חדש.",
  limited: "יותר מדי ניסיונות בזמן קצר. נסו שוב בעוד כמה דקות.",
  inactive: "החשבון הזה אינו פעיל.",
  unavailable: "שיטת הכניסה הזו עוד לא פעילה במערכת.",
  captcha: "השלימו את בדיקת האבטחה ונסו שוב.",
  network: "אין חיבור לשרת. בדקו את החיבור לאינטרנט ונסו שוב.",
  failed: "הפעולה נכשלה. נסו שוב בעוד רגע.",
};

/**
 * Why a sign-in link did not work, from the error Supabase put in the URL or
 * the one exchanging it failed with. Drives the message on /login.
 */
export type LinkProblem = "expired" | "browser" | "link";

export const linkProblem = (error: ErrorLike | { error_code?: string | null; error?: string | null }): LinkProblem => {
  const record = (error ?? {}) as Record<string, unknown>;
  const code = String(record.code ?? record.error_code ?? "");
  const message = String(record.message ?? record.error_description ?? "");
  if (code === "otp_expired" || /expired|invalid or has expired/i.test(message)) return "expired";
  // A PKCE link opened in a different browser from the one that asked for it.
  if (code === "bad_code_verifier" || code === "flow_state_not_found" || /code verifier|flow state/i.test(message)) {
    return "browser";
  }
  return "link";
};

export const LINK_MESSAGES: Record<LinkProblem, string> = {
  expired: "הקישור כבר נוצל או שפג תוקפו. בקשו קישור חדש, או הקלידו את הקוד מהמייל.",
  browser: "הקישור נפתח בדפדפן אחר מזה שבו ביקשתם אותו. הקלידו כאן את הקוד שבמייל, או בקשו קישור חדש מהדפדפן הזה.",
  link: "הקישור לא תקין או שפג תוקפו. אפשר לבקש קישור חדש.",
};
