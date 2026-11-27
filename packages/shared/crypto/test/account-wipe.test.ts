import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

/** Every buffer the KDF and AEAD layers hand to account.ts, so the test can check it was wiped. */
const derived: Uint8Array[] = [];
const decrypted: Uint8Array[] = [];

vi.mock("../src/kdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/kdf")>();
  return {
    ...actual,
    deriveSubkeys: (masterKey: Uint8Array) => {
      const keys = actual.deriveSubkeys(masterKey);
      derived.push(keys.encKey);
      return keys;
    },
  };
});

vi.mock("../src/aead", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/aead")>();
  return {
    ...actual,
    decryptBlob: (key: Uint8Array, blob: string, aad: string) => {
      const plaintext = actual.decryptBlob(key, blob, aad);
      decrypted.push(plaintext);
      return plaintext;
    },
  };
});

const { CryptoError, createAccount, deriveLoginKeys, initCrypto, rewrapUserKey, unlockAccount } =
  await import("../src/index");

const zeroed = (bytes: Uint8Array) => bytes.every((b) => b === 0);

beforeAll(initCrypto);
beforeEach(() => {
  derived.length = 0;
  decrypted.length = 0;
});

describe("account key hygiene", () => {
  test("createAccount wipes its internal encKey", () => {
    createAccount("master password 1");
    expect(derived).toHaveLength(1);
    expect(derived.every(zeroed)).toBe(true);
  });

  test("rewrapUserKey wipes its internal encKey", () => {
    const { keys } = createAccount("old password");
    derived.length = 0;
    rewrapUserKey("new password", keys.userKey);
    expect(derived).toHaveLength(1);
    expect(derived.every(zeroed)).toBe(true);
  });

  test("unlockAccount wipes userKey and privateKey when the public key does not match", () => {
    const a = createAccount("pw-a");
    const b = createAccount("pw-b");
    const login = deriveLoginKeys("pw-a", a.material.kdfSalt, a.material.kdfParams);
    decrypted.length = 0;
    expect(() =>
      unlockAccount(login.encKey, { ...a.material, publicKey: b.material.publicKey }),
    ).toThrow(CryptoError);
    expect(decrypted).toHaveLength(2);
    expect(decrypted.every(zeroed)).toBe(true);
  });

  test("unlockAccount wipes userKey when the private key cannot be decrypted", () => {
    const a = createAccount("pw-a");
    const b = createAccount("pw-b");
    const login = deriveLoginKeys("pw-a", a.material.kdfSalt, a.material.kdfParams);
    decrypted.length = 0;
    expect(() =>
      unlockAccount(login.encKey, {
        ...a.material,
        encryptedPrivateKey: b.material.encryptedPrivateKey,
      }),
    ).toThrow(CryptoError);
    expect(decrypted).toHaveLength(1);
    expect(decrypted.every(zeroed)).toBe(true);
  });

  test("a successful unlock leaves the returned keys intact", () => {
    const { material } = createAccount("pw");
    const login = deriveLoginKeys("pw", material.kdfSalt, material.kdfParams);
    const keys = unlockAccount(login.encKey, material);
    expect(zeroed(keys.userKey)).toBe(false);
    expect(zeroed(keys.privateKey)).toBe(false);
  });
});
