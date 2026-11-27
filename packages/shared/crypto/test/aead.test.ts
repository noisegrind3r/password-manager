import { beforeAll, describe, expect, test } from "vitest";
import {
  CryptoError,
  decryptBlob,
  encryptBlob,
  fromBase64,
  generateKey,
  initCrypto,
  toBase64,
  utf8Decode,
  utf8Encode,
  wipe,
} from "../src/index";

beforeAll(initCrypto);

describe("encryptBlob / decryptBlob", () => {
  test("round-trips with the same key and AAD", () => {
    const key = generateKey();
    const blob = encryptBlob(key, utf8Encode("secret"), "aad-1");
    expect(utf8Decode(decryptBlob(key, blob, "aad-1"))).toBe("secret");
  });

  test("uses a fresh nonce every time", () => {
    const key = generateKey();
    expect(encryptBlob(key, utf8Encode("x"), "a")).not.toBe(encryptBlob(key, utf8Encode("x"), "a"));
  });

  test("starts with version byte 1", () => {
    const blob = encryptBlob(generateKey(), utf8Encode("x"), "a");
    expect(fromBase64(blob)[0]).toBe(1);
  });

  test("fails with a different AAD", () => {
    const key = generateKey();
    const blob = encryptBlob(key, utf8Encode("x"), "item:a");
    expect(() => decryptBlob(key, blob, "item:b")).toThrow(CryptoError);
  });

  test("fails with a different key", () => {
    const blob = encryptBlob(generateKey(), utf8Encode("x"), "a");
    expect(() => decryptBlob(generateKey(), blob, "a")).toThrow(CryptoError);
  });

  test("fails when any ciphertext byte is flipped", () => {
    const key = generateKey();
    const bytes = fromBase64(encryptBlob(key, utf8Encode("hello"), "a"));
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 0x01;
    expect(() => decryptBlob(key, toBase64(bytes), "a")).toThrow(CryptoError);
  });

  test("rejects truncated blobs, unknown versions and invalid base64", () => {
    const key = generateKey();
    const bytes = fromBase64(encryptBlob(key, utf8Encode("hello"), "a"));
    expect(() => decryptBlob(key, toBase64(bytes.subarray(0, 20)), "a")).toThrow(CryptoError);
    const wrongVersion = bytes.slice();
    wrongVersion[0] = 2;
    expect(() => decryptBlob(key, toBase64(wrongVersion), "a")).toThrow(CryptoError);
    expect(() => decryptBlob(key, "%%%not-base64%%%", "a")).toThrow(CryptoError);
  });

  test("wipe zeroes a key in place", () => {
    const key = generateKey();
    wipe(key);
    expect(Array.from(key).every((b) => b === 0)).toBe(true);
  });
});
