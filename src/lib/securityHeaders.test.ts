import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "./securityHeaders";

const header = (name: string, dev = false, preview = false) =>
  securityHeaders({ dev, preview }).find((h) => h.key === name)?.value;

describe("security headers", () => {
  it("refuses being framed, anywhere", () => {
    expect(header("X-Frame-Options")).toBe("DENY");
    expect(contentSecurityPolicy({ dev: false, preview: false })).toContain("frame-ancestors 'none'");
  });

  it("lets data go only to this site and Supabase (and Turnstile)", () => {
    const csp = contentSecurityPolicy({ dev: false, preview: false });
    expect(csp).toContain("connect-src 'self' https://*.supabase.co wss://*.supabase.co https://challenges.cloudflare.com");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("form-action 'self'");
  });

  it("allows no eval in production, and the dev server's needs only in dev", () => {
    expect(contentSecurityPolicy({ dev: false, preview: false })).not.toContain("unsafe-eval");
    expect(contentSecurityPolicy({ dev: true, preview: false })).toContain("unsafe-eval");
    expect(contentSecurityPolicy({ dev: true, preview: false })).not.toContain("upgrade-insecure-requests");
  });

  it("lets Vercel's toolbar in on preview deployments only", () => {
    expect(contentSecurityPolicy({ dev: false, preview: true })).toContain("https://vercel.live");
    expect(contentSecurityPolicy({ dev: false, preview: false })).not.toContain("vercel.live");
  });

  it("sends HSTS, nosniff, a strict referrer and no device permissions in production", () => {
    expect(header("Strict-Transport-Security")).toContain("max-age=63072000");
    expect(header("Strict-Transport-Security", true)).toBeUndefined();
    expect(header("X-Content-Type-Options")).toBe("nosniff");
    expect(header("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(header("Permissions-Policy")).toContain("camera=()");
  });
});
