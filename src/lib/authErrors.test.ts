import { describe, expect, it } from "vitest";
import { authProblem, linkProblem } from "./authErrors";

describe("authProblem", () => {
  it("is nothing when there is no error", () => {
    expect(authProblem(null, "verify")).toBeNull();
  });

  it("reads rate limits from the status or the code", () => {
    expect(authProblem({ status: 429, message: "x" }, "send")).toBe("limited");
    expect(authProblem({ status: 400, code: "over_sms_send_rate_limit" }, "send")).toBe("limited");
    expect(authProblem({ status: 400, code: "over_request_rate_limit" }, "verify")).toBe("limited");
  });

  it("gives one answer for a wrong, a used and an expired code (no hints)", () => {
    expect(authProblem({ status: 403, code: "otp_expired", message: "Token has expired or is invalid" }, "verify")).toBe(
      "wrong-or-expired",
    );
    expect(authProblem({ status: 400, message: "Invalid token" }, "verify")).toBe("wrong-or-expired");
  });

  it("recognises an inactive account refused by the token hook", () => {
    expect(authProblem({ status: 403, message: "החשבון הזה אינו פעיל." }, "verify")).toBe("inactive");
    expect(authProblem({ status: 400, code: "user_banned", message: "User is banned" }, "verify")).toBe("inactive");
  });

  it("recognises a provider that is off, a failed bot-check and no network", () => {
    expect(authProblem({ code: "phone_provider_disabled" }, "send")).toBe("unavailable");
    expect(authProblem({ message: "Unsupported phone provider" }, "send")).toBe("unavailable");
    expect(authProblem({ code: "captcha_failed" }, "send")).toBe("captcha");
    expect(authProblem({ name: "AuthRetryableFetchError", status: 0 }, "send")).toBe("network");
  });

  it("falls back to a general failure when sending", () => {
    expect(authProblem({ status: 500, message: "boom" }, "send")).toBe("failed");
  });
});

describe("linkProblem", () => {
  it("tells an expired or used link apart", () => {
    expect(linkProblem({ error_code: "otp_expired" })).toBe("expired");
    expect(linkProblem({ message: "Email link is invalid or has expired" })).toBe("expired");
  });

  it("tells a link opened in another browser apart", () => {
    expect(linkProblem({ code: "bad_code_verifier" })).toBe("browser");
    expect(linkProblem({ code: "flow_state_not_found" })).toBe("browser");
    expect(linkProblem({ message: "invalid request: both auth code and code verifier should be non-empty" })).toBe("browser");
  });

  it("calls anything else a bad link", () => {
    expect(linkProblem(null)).toBe("link");
    expect(linkProblem({ message: "boom" })).toBe("link");
  });
});
