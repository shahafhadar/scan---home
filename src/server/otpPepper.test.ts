import { afterEach, describe, expect, it, vi } from "vitest";
import { otpPepper } from "./otpBudget";

afterEach(() => vi.unstubAllEnvs());

describe("otpPepper", () => {
  it("uses OTP_PEPPER when it is set", () => {
    vi.stubEnv("OTP_PEPPER", "explicit");
    vi.stubEnv("SEND_SMS_HOOK_SECRET", "v1,whsec_abc");
    expect(otpPepper()).toBe("explicit");
  });

  it("derives one from the SMS hook secret otherwise, so the budget is on whenever SMS is", () => {
    vi.stubEnv("OTP_PEPPER", "");
    vi.stubEnv("SEND_SMS_HOOK_SECRET", "v1,whsec_abc");
    const pepper = otpPepper();
    expect(pepper).toMatch(/^[0-9a-f]{64}$/);
    // Stable, and not the secret itself.
    expect(otpPepper()).toBe(pepper);
    expect(pepper).not.toContain("whsec_abc");
  });

  it("is null when neither exists (and then no text can be sent anyway)", () => {
    vi.stubEnv("OTP_PEPPER", "");
    vi.stubEnv("SEND_SMS_HOOK_SECRET", "");
    expect(otpPepper()).toBeNull();
  });
});
