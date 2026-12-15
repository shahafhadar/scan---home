import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyOtp = vi.fn();
const exchangeCodeForSession = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  supabaseServer: vi.fn(async () => ({ auth: { verifyOtp, exchangeCodeForSession } })),
}));
const { GET } = await import("./route");

const land = async (query: string) => {
  const response = await GET(new Request(`https://app.test/auth/callback${query}`));
  return new URL(response.headers.get("location") ?? "").pathname + new URL(response.headers.get("location") ?? "").search;
};

beforeEach(() => {
  verifyOtp.mockReset().mockResolvedValue({ error: null });
  exchangeCodeForSession.mockReset().mockResolvedValue({ error: null });
});

describe("/auth/callback", () => {
  it("hands a link with no query to the page that reads the URL fragment", async () => {
    // The default email puts the session in #access_token=…, which the server never sees.
    expect(await land("")).toBe("/auth/confirm");
    expect(verifyOtp).not.toHaveBeenCalled();
    expect(exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it("verifies a token_hash link on the server, then sends the person on", async () => {
    expect(await land("?token_hash=abc&type=email")).toBe("/auth/confirm");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "abc", type: "email" });
  });

  it("confirms a new e-mail address the same way", async () => {
    expect(await land("?token_hash=abc&type=email_change")).toBe("/auth/confirm");
    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: "abc", type: "email_change" });
  });

  it("exchanges a PKCE code", async () => {
    expect(await land("?code=xyz")).toBe("/auth/confirm");
    expect(exchangeCodeForSession).toHaveBeenCalledWith("xyz");
  });

  it("says when a link has expired or was already used", async () => {
    verifyOtp.mockResolvedValue({ error: { code: "otp_expired", message: "Email link is invalid or has expired" } });
    expect(await land("?token_hash=abc&type=email")).toBe("/login?error=expired");
    expect(await land("?error=access_denied&error_code=otp_expired&error_description=x")).toBe("/login?error=expired");
  });

  it("says when a PKCE link was opened in another browser", async () => {
    exchangeCodeForSession.mockResolvedValue({ error: { code: "bad_code_verifier", message: "code verifier mismatch" } });
    expect(await land("?code=xyz")).toBe("/login?error=browser");
  });

  it("sends any other failure back to login with a general error", async () => {
    verifyOtp.mockResolvedValue({ error: new Error("boom") });
    expect(await land("?token_hash=abc&type=email")).toBe("/login?error=link");
    expect(await land("?token_hash=abc")).toBe("/login?error=link");
  });
});
