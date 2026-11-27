import { describe, expect, test } from "vitest";
import { base32Decode, parseTotpSecret, TotpError, type TotpParams, totpNow } from "../src/index";

const ascii = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;
const SEEDS = {
  "SHA-1": ascii("12345678901234567890"),
  "SHA-256": ascii("12345678901234567890123456789012"),
  "SHA-512": ascii("1234567890123456789012345678901234567890123456789012345678901234"),
} as const;
const VECTORS: [number, string, string, string][] = [
  [59, "94287082", "46119246", "90693936"],
  [1111111109, "07081804", "68084774", "25091201"],
  [1234567890, "89005924", "91819424", "93441116"],
  [2000000000, "69279037", "90698825", "38618901"],
];

describe("totpNow", () => {
  test("matches RFC 6238 vectors for SHA-1, SHA-256 and SHA-512", async () => {
    for (const [t, sha1, sha256, sha512] of VECTORS) {
      const at = (algorithm: TotpParams["algorithm"]) =>
        totpNow({ secret: SEEDS[algorithm], digits: 8, period: 30, algorithm }, t * 1000);
      expect((await at("SHA-1")).code).toBe(sha1);
      expect((await at("SHA-256")).code).toBe(sha256);
      expect((await at("SHA-512")).code).toBe(sha512);
    }
  });

  test("reports the seconds left in the current period", async () => {
    const params: TotpParams = {
      secret: SEEDS["SHA-1"],
      digits: 6,
      period: 30,
      algorithm: "SHA-1",
    };
    expect((await totpNow(params, 59_000)).secondsRemaining).toBe(1);
    expect((await totpNow(params, 60_000)).secondsRemaining).toBe(30);
    expect((await totpNow(params, 59_000)).code).toBe("287082");
  });
});

describe("parseTotpSecret", () => {
  test("accepts a bare base32 secret with defaults", () => {
    const p = parseTotpSecret(" gezd gnbv gy3t qojq gezd gnbv gy3t qojq ");
    expect(p).toMatchObject({ digits: 6, period: 30, algorithm: "SHA-1" });
    expect(new TextDecoder().decode(p.secret)).toBe("12345678901234567890");
  });

  test("reads digits, period and algorithm from an otpauth URI", () => {
    const p = parseTotpSecret(
      "otpauth://totp/ACME:alice@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ACME&algorithm=SHA256&digits=8&period=60",
    );
    expect(p).toMatchObject({ digits: 8, period: 60, algorithm: "SHA-256" });
  });

  test("rejects garbage, non-TOTP URIs and unsupported parameters", () => {
    for (const bad of [
      "",
      "not base32!",
      "otpauth://hotp/x?secret=GEZDGNBV",
      "otpauth://totp/x",
      "otpauth://totp/x?secret=GEZDGNBV&digits=7",
      "otpauth://totp/x?secret=GEZDGNBV&algorithm=MD5",
      "otpauth://totp/x?secret=GEZDGNBV&period=0",
    ]) {
      expect(() => parseTotpSecret(bad), bad).toThrow(TotpError);
    }
  });

  test("base32Decode rejects invalid characters", () => {
    expect(() => base32Decode("01!")).toThrow(TotpError);
  });
});
