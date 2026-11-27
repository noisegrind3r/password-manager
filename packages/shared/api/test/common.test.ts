import { describe, expect, test } from "vitest";
import { base64Blob, DEFAULT_KDF_PARAMS, Email, KdfParams, Key32, Salt16 } from "../src/index";

/** Standard padded base64 of `n` arbitrary bytes (btoa exists in browsers and Node). */
const b64 = (n: number) => btoa("x".repeat(n));

describe("Email", () => {
  test("trims and lowercases", () => {
    expect(Email.parse("  Alice@Example.COM ")).toBe("alice@example.com");
  });
  test("rejects garbage", () => {
    expect(Email.safeParse("not-an-email").success).toBe(false);
  });
});

describe("binary fields", () => {
  test("Key32 accepts exactly 32 bytes", () => {
    expect(Key32.safeParse(b64(32)).success).toBe(true);
    expect(Key32.safeParse(b64(31)).success).toBe(false);
    expect(Key32.safeParse(b64(33)).success).toBe(false);
  });
  test("Salt16 accepts exactly 16 bytes", () => {
    expect(Salt16.safeParse(b64(16)).success).toBe(true);
    expect(Salt16.safeParse(b64(32)).success).toBe(false);
  });
  test("base64Blob enforces an upper bound and base64 alphabet", () => {
    const schema = base64Blob(300);
    expect(schema.safeParse(b64(300)).success).toBe(true);
    expect(schema.safeParse(b64(400)).success).toBe(false);
    expect(schema.safeParse("not base64!").success).toBe(false);
  });
});

describe("KdfParams", () => {
  test("accepts the defaults", () => {
    expect(KdfParams.parse(DEFAULT_KDF_PARAMS)).toEqual({ m: 65536, t: 3, p: 1 });
  });
  test("rejects memory above 1 GiB", () => {
    expect(KdfParams.safeParse({ m: 1_048_576, t: 3, p: 1 }).success).toBe(true);
    expect(KdfParams.safeParse({ m: 1_048_577, t: 3, p: 1 }).success).toBe(false);
  });
  test("rejects parameters weaker than the defaults", () => {
    expect(KdfParams.safeParse({ m: 1024, t: 3, p: 1 }).success).toBe(false);
    expect(KdfParams.safeParse({ m: 65536, t: 1, p: 1 }).success).toBe(false);
    expect(KdfParams.safeParse({ m: 65536, t: 3, p: 4 }).success).toBe(false);
  });
});
