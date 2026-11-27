import { beforeAll, expect, test } from "vitest";
import {
  fakeKdfSalt,
  hashAuthKey,
  hashToken,
  initServerCrypto,
  openSecret,
  randomToken,
  safeEqual,
  sealSecret,
  verifyAuthKey,
} from "../src/security/crypto";

beforeAll(initServerCrypto);

test("authKey hashes verify only the original key", () => {
  const hash = hashAuthKey("key-a");
  expect(hash.startsWith("$argon2id$")).toBe(true);
  expect(verifyAuthKey(hash, "key-a")).toBe(true);
  expect(verifyAuthKey(hash, "key-b")).toBe(false);
});

test("fake prelogin salts are deterministic, 16 bytes and per email", () => {
  const secret = new Uint8Array(32).fill(9);
  const a = fakeKdfSalt(secret, "a@example.com");
  expect(a).toBe(fakeKdfSalt(secret, "a@example.com"));
  expect(Buffer.from(a, "base64")).toHaveLength(16);
  expect(a).not.toBe(fakeKdfSalt(secret, "b@example.com"));
});

test("sealed secrets round-trip and fail with another key", () => {
  const key = new Uint8Array(32).fill(3);
  const sealed = sealSecret(key, "JBSWY3DPEHPK3PXP");
  expect(openSecret(key, sealed)).toBe("JBSWY3DPEHPK3PXP");
  expect(() => openSecret(new Uint8Array(32).fill(4), sealed)).toThrow();
});

test("tokens are random and hashes are stable", () => {
  expect(randomToken()).not.toBe(randomToken());
  expect(hashToken("abc")).toBe(hashToken("abc"));
  expect(safeEqual("123456", "123456")).toBe(true);
  expect(safeEqual("123456", "123457")).toBe(false);
  expect(safeEqual("1", "12")).toBe(false);
});
