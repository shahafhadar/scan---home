import { createHmac } from "node:crypto";
import { one } from "./db";

/**
 * A budget on sign-in code requests, on top of Supabase Auth's own limits, so
 * nobody can run up 019 cost or flood one number with texts (see the
 * 20261122000001_otp_abuse migration for the actual limits).
 *
 * Identifiers are hashed with a server-side pepper before they ever reach the
 * database, so no phone number or e-mail is stored in the clear.
 *
 * The pepper is OTP_PEPPER when set. Without it, one is derived from the Send
 * SMS hook's secret -- which must exist for a single text to go out -- so the
 * budget is on whenever SMS sign-in is, rather than waiting for a setting
 * someone may never add. (Rotating that secret resets the budget; harmless.)
 *
 * There is no per-IP part: the hook is called by Supabase's servers, so the
 * IP it would see is theirs, not the person's. A service-wide hourly cap
 * stands in for it (reserve_otp_send).
 *
 * It guards cost, not access -- Supabase still gates sign-in -- so a database
 * error lets the request through rather than taking sign-in down. Only a
 * definite "over budget" stops a send.
 */
const peppered = (pepper: string, value: string): string =>
  createHmac("sha256", pepper).update(value).digest("hex");

export const otpPepper = (): string | null => {
  if (process.env.OTP_PEPPER) return process.env.OTP_PEPPER;
  const hookSecret = process.env.SEND_SMS_HOOK_SECRET;
  return hookSecret ? peppered(hookSecret, "scan-home otp budget pepper v1") : null;
};

export const reserveOtpSend = async (input: {
  /** The destination in canonical form: an E.164 number or a lower-cased e-mail. */
  identifier: string;
  channel?: "sms" | "email";
}): Promise<boolean> => {
  const pepper = otpPepper();
  if (!pepper) return true; // no SMS secret, so no SMS either; Supabase still limits.

  const channel = input.channel ?? "sms";
  try {
    const row = await one<{ ok: boolean }>(`SELECT public.reserve_otp_send($1, NULL, $2) AS ok`, [
      peppered(pepper, `${channel}:${input.identifier}`),
      channel,
    ]);
    return row?.ok ?? true;
  } catch (error) {
    // A cost guard must never take sign-in down: let it through, but say so.
    console.error("otp-budget:", error instanceof Error ? error.message : "unexpected failure");
    return true;
  }
};
