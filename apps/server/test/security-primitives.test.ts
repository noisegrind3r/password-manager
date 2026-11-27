import { describe, expect, test } from "vitest";
import { FailureLimiter } from "../src/security/failure-limiter";
import { generateRecoveryCodes, hashRecoveryCode } from "../src/security/recovery";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  otpauthUri,
  totpCode,
  totpStep,
  verifyTotp,
} from "../src/security/totp";

// RFC 6238 appendix B, SHA-1 seed "12345678901234567890" (last 6 digits of the 8-digit values)
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));

describe("base32", () => {
  test("encodes the RFC seed and round-trips", () => {
    expect(RFC_SECRET).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode(RFC_SECRET).toString("ascii")).toBe("12345678901234567890");
  });
  test("decoding ignores case, spaces and padding, and rejects bad characters", () => {
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq==").toString("ascii")).toBe(
      "12345678901234567890",
    );
    expect(() => base32Decode("01!")).toThrow();
  });
});

describe("TOTP", () => {
  test("matches RFC 6238 vectors", () => {
    expect(totpCode(RFC_SECRET, totpStep(59_000))).toBe("287082");
    expect(totpCode(RFC_SECRET, totpStep(1_111_111_109_000))).toBe("081804");
    expect(totpCode(RFC_SECRET, totpStep(1_234_567_890_000))).toBe("005924");
  });

  test("accepts the previous, current and next step and returns the matched step", () => {
    const now = 1_234_567_890_000;
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now, null)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now, null)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now, null)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 2), now, null)).toBeNull();
  });

  test("never accepts a step at or before the last used one", () => {
    const now = 1_234_567_890_000;
    const step = totpStep(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now, step - 1)).toBeNull();
  });

  test("generated secrets are 160-bit base32 and build an otpauth URI", () => {
    const secret = generateTotpSecret();
    expect(base32Decode(secret)).toHaveLength(20);
    expect(otpauthUri(secret, "alice@example.com", "PM Test")).toBe(
      `otpauth://totp/PM%20Test:alice%40example.com?secret=${secret}&issuer=PM%20Test&algorithm=SHA1&digits=6&period=30`,
    );
  });
});

describe("recovery codes", () => {
  test("are ten distinct grouped codes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes)
      expect(code).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}$/);
  });
  test("hash the same regardless of case, dashes and spaces", () => {
    const [code = ""] = generateRecoveryCodes(1);
    const sloppy = ` ${code.toUpperCase().replaceAll("-", " ")} `;
    expect(hashRecoveryCode(sloppy)).toBe(hashRecoveryCode(code));
  });
});

describe("FailureLimiter", () => {
  const t0 = new Date("2026-01-01T00:00:00Z");
  const at = (ms: number) => new Date(t0.getTime() + ms);

  test("blocks after the maximum failures within the window and unblocks afterwards", () => {
    const limiter = new FailureLimiter(3, 60_000);
    for (let i = 0; i < 3; i++) limiter.recordFailure("a@x", at(i));
    expect(limiter.isBlocked("a@x", at(10))).toBe(true);
    expect(limiter.isBlocked("b@x", at(10))).toBe(false);
    expect(limiter.isBlocked("a@x", at(60_001))).toBe(false);
  });

  test("reset clears the counter", () => {
    const limiter = new FailureLimiter(1, 60_000);
    limiter.recordFailure("a@x", t0);
    limiter.reset("a@x");
    expect(limiter.isBlocked("a@x", t0)).toBe(false);
  });
});
