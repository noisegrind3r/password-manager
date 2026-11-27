import { beforeAll, describe, expect, test } from "vitest";
import {
  CryptoError,
  deriveLoginKeys,
  deriveMasterKey,
  deriveSubkeys,
  initCrypto,
  toBase64,
} from "../src/index";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const SALT = Uint8Array.from({ length: 16 }, (_, i) => i);
const PARAMS = { m: 65536, t: 3, p: 1 } as const;

beforeAll(initCrypto);

describe("key derivation", () => {
  test("matches the pinned Argon2id + BLAKE2b vectors", () => {
    const master = deriveMasterKey("correct horse battery staple", SALT, PARAMS);
    expect(hex(master)).toBe("0d1a3c6523c8f06e4e0af9c515aa5b5448cfebd6838f2d52c3d8b6ef8ddc3c2e");
    const { encKey, authKey } = deriveSubkeys(master);
    expect(hex(encKey)).toBe("9d4348766a01d96cc32102c2aec61510fd9c9b2ae95f8b843941bcb1a10b87bb");
    expect(hex(authKey)).toBe("cbb0ae7d559c9fc703ca44ed1958cdb425a6d8b4812b8e98dad33b784cab141a");
  });

  test("NFC and NFD forms derive the same keys", () => {
    const salt = toBase64(SALT);
    const nfc = deriveLoginKeys("café pass phrase", salt, PARAMS);
    const nfd = deriveLoginKeys("café pass phrase", salt, PARAMS);
    expect(nfd.authKey).toBe(nfc.authKey);
    expect(hex(nfd.encKey)).toBe(hex(nfc.encKey));
  });

  test("refuses KDF parameters weaker than the floor (e.g. sent by a malicious server)", () => {
    expect(() => deriveMasterKey("pw", SALT, { m: 1024, t: 1, p: 1 })).toThrow(CryptoError);
    expect(() => deriveLoginKeys("pw", toBase64(SALT), { m: 65536, t: 2, p: 1 })).toThrow(
      CryptoError,
    );
  });

  test("refuses a memory cost above the ceiling", () => {
    expect(() => deriveMasterKey("pw", SALT, { m: 1_048_577, t: 3, p: 1 })).toThrow(CryptoError);
  });

  test("refuses a salt of the wrong length", () => {
    expect(() => deriveMasterKey("pw", new Uint8Array(8), PARAMS)).toThrow(CryptoError);
  });
});
