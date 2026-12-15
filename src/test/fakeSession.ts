/** A Supabase access token as GoTrue issues it, for route tests. Not signed. */
export const fakeAccessToken = (sub: string, signedInMsAgo: number): string => {
  const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const at = Math.floor((Date.now() - signedInMsAgo) / 1000);
  return `${b64({ alg: "HS256" })}.${b64({ sub, role: "authenticated", amr: [{ method: "otp", timestamp: at }] })}.sig`;
};

export const RECENT = 60 * 1000;
export const STALE = 60 * 60 * 1000;
