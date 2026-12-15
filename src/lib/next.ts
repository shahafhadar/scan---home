/**
 * Where to go after signing in: a path on this site, or home. Anything else
 * -- another origin, a protocol-relative "//host", a backslash trick, a very
 * long or odd string -- is home, so a link cannot use sign-in to send
 * someone elsewhere.
 */
export const safeNext = (value: unknown): string => {
  if (typeof value !== "string" || value.length > 300) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return "/";
  return value;
};

const KEY = "scan-home-next";

/**
 * Kept across the sign-in link, which opens in a fresh page. Lost if the
 * link is opened in another browser, and then home is the right place anyway.
 */
export const rememberNext = (next: string): void => {
  try {
    if (next === "/") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    // Storage blocked: the person lands at home.
  }
};

export const takeNext = (): string => {
  try {
    const next = safeNext(localStorage.getItem(KEY));
    localStorage.removeItem(KEY);
    return next;
  } catch {
    return "/";
  }
};
