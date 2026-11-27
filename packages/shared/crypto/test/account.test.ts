import { beforeAll, describe, expect, test } from "vitest";
import {
  CryptoError,
  createAccount,
  deriveLoginKeys,
  initCrypto,
  rewrapUserKey,
  unlockAccount,
} from "../src/index";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

beforeAll(initCrypto);

describe("account keys", () => {
  test("login with the same password reproduces authKey and unlocks the same keys", () => {
    const { material, keys } = createAccount("master password 1");
    const login = deriveLoginKeys("master password 1", material.kdfSalt, material.kdfParams);
    expect(login.authKey).toBe(material.authKey);
    const unlocked = unlockAccount(login.encKey, material);
    expect(hex(unlocked.userKey)).toBe(hex(keys.userKey));
    expect(hex(unlocked.privateKey)).toBe(hex(keys.privateKey));
    expect(hex(unlocked.publicKey)).toBe(hex(keys.publicKey));
  });

  test("a wrong password cannot unlock the account", () => {
    const { material } = createAccount("master password 1");
    const wrong = deriveLoginKeys("master password 2", material.kdfSalt, material.kdfParams);
    expect(wrong.authKey).not.toBe(material.authKey);
    expect(() => unlockAccount(wrong.encKey, material)).toThrow(CryptoError);
  });

  test("detects a public key that does not belong to the private key", () => {
    const a = createAccount("pw-a");
    const b = createAccount("pw-b");
    const login = deriveLoginKeys("pw-a", a.material.kdfSalt, a.material.kdfParams);
    expect(() =>
      unlockAccount(login.encKey, { ...a.material, publicKey: b.material.publicKey }),
    ).toThrow(CryptoError);
  });

  test("malformed base64 from the server surfaces as CryptoError", () => {
    const { material } = createAccount("master password 1");
    expect(() =>
      deriveLoginKeys("master password 1", "!!not base64!!", material.kdfParams),
    ).toThrow(CryptoError);
    const login = deriveLoginKeys("master password 1", material.kdfSalt, material.kdfParams);
    expect(() => unlockAccount(login.encKey, { ...material, publicKey: "!!not base64!!" })).toThrow(
      CryptoError,
    );
  });

  test("rewrapUserKey keeps the userKey and changes salt and authKey", () => {
    const { material, keys } = createAccount("old password");
    const rewrapped = rewrapUserKey("new password", keys.userKey);
    expect(rewrapped.kdfSalt).not.toBe(material.kdfSalt);
    const login = deriveLoginKeys("new password", rewrapped.kdfSalt, rewrapped.kdfParams);
    expect(login.authKey).toBe(rewrapped.authKey);
    const unlocked = unlockAccount(login.encKey, {
      ...material,
      protectedUserKey: rewrapped.protectedUserKey,
    });
    expect(hex(unlocked.userKey)).toBe(hex(keys.userKey));
  });
});
