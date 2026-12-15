import { describe, expect, it } from "vitest";
import { REAUTH_MAX_AGE_MS, isRecentAuth, sessionAuthTime, tokenSubject } from "./reauth";

const now = Date.parse("2026-12-09T12:00:00Z");
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = (payload: unknown) => `${b64({ alg: "HS256" })}.${b64(payload)}.signature`;
const seconds = (ms: number) => Math.floor(ms / 1000);

describe("sessionAuthTime", () => {
  it("reads when this session signed in from its amr claim", () => {
    const at = now - 60_000;
    expect(sessionAuthTime(token({ sub: "u1", amr: [{ method: "otp", timestamp: seconds(at) }] }))).toBe(seconds(at) * 1000);
  });

  it("takes the newest method when there are several", () => {
    const amr = [
      { method: "otp", timestamp: seconds(now - 3_600_000) },
      { method: "otp", timestamp: seconds(now - 120_000) },
    ];
    expect(sessionAuthTime(token({ amr }))).toBe(seconds(now - 120_000) * 1000);
  });

  it("is null for a token without amr, a malformed token, or none (fail closed)", () => {
    expect(sessionAuthTime(token({ sub: "u1" }))).toBeNull();
    expect(sessionAuthTime(token({ amr: [{ method: "otp", timestamp: "yesterday" }] }))).toBeNull();
    expect(sessionAuthTime("not.a.jwt")).toBeNull();
    expect(sessionAuthTime("garbage")).toBeNull();
    expect(sessionAuthTime(null)).toBeNull();
  });

  it("reads the token's subject", () => {
    expect(tokenSubject(token({ sub: "u1" }))).toBe("u1");
    expect(tokenSubject("garbage")).toBeNull();
  });
});

describe("isRecentAuth", () => {
  it("accepts a sign-in inside the window", () => {
    expect(isRecentAuth(now - REAUTH_MAX_AGE_MS + 1000, now)).toBe(true);
    expect(isRecentAuth(now, now)).toBe(true);
  });

  it("rejects a sign-in past the window", () => {
    expect(isRecentAuth(now - REAUTH_MAX_AGE_MS - 1000, now)).toBe(false);
  });

  it("rejects a missing time, and a time from the future", () => {
    expect(isRecentAuth(null, now)).toBe(false);
    expect(isRecentAuth(undefined, now)).toBe(false);
    expect(isRecentAuth(Number.NaN, now)).toBe(false);
    expect(isRecentAuth(now + 10 * 60_000, now)).toBe(false);
  });
});
