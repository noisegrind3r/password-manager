import { CryptoError, generateKey, initCrypto } from "@pm/crypto";
import { beforeAll, describe, expect, test } from "vitest";
import {
  type ItemPayload,
  openFolderName,
  openItem,
  sealFolderName,
  sealItem,
  uuidv7,
} from "../src/index";

beforeAll(initCrypto);

const USER = "0190f1d2-0000-7000-8000-000000000001";
const login: ItemPayload = {
  schemaVersion: 1,
  type: "login",
  name: "pgAdmin prod",
  favorite: true,
  notes: "ops only",
  login: {
    username: "admin",
    password: "s3cret!",
    totp: "JBSWY3DPEHPK3PXP",
    uris: [{ uri: "https://pgadmin-prod.site.com/login", match: "host" }],
  },
  passwordHistory: [{ password: "old", changedAt: "2026-01-01T00:00:00.000Z" }],
};

describe("sealItem / openItem", () => {
  test("round-trips a login item", () => {
    const userKey = generateKey();
    const id = uuidv7();
    const sealed = sealItem(userKey, USER, id, login);
    expect(sealed.id).toBe(id);
    expect(sealed.type).toBe("login");
    expect(openItem(userKey, USER, sealed)).toEqual(login);
  });

  test("round-trips a secure note", () => {
    const userKey = generateKey();
    const note: ItemPayload = { schemaVersion: 1, type: "note", name: "Wi-Fi", favorite: false };
    expect(openItem(userKey, USER, sealItem(userKey, USER, uuidv7(), note))).toEqual(note);
  });

  test("detects encrypted data moved to another item id (AAD binding)", () => {
    const userKey = generateKey();
    const a = sealItem(userKey, USER, uuidv7(), login);
    const b = sealItem(userKey, USER, uuidv7(), login);
    expect(() => openItem(userKey, USER, { ...b, encryptedData: a.encryptedData })).toThrow(
      CryptoError,
    );
    expect(() => openItem(userKey, USER, { ...a, id: b.id })).toThrow(CryptoError);
  });

  test("detects a type in metadata that differs from the encrypted payload", () => {
    const userKey = generateKey();
    const sealed = sealItem(userKey, USER, uuidv7(), login);
    expect(() => openItem(userKey, USER, { ...sealed, type: "note" })).toThrow(CryptoError);
  });

  test("refuses to seal an item whose encrypted data exceeds the server limit", () => {
    const userKey = generateKey();
    const uri = { uri: `https://example.com/${"a".repeat(1900)}`, match: "host" as const };
    const huge: ItemPayload = {
      ...login,
      login: { ...login.login, uris: Array.from({ length: 50 }, () => uri) },
    };
    expect(() => sealItem(userKey, USER, uuidv7(), huge)).toThrow(/too large/);
  });

  test("refuses to seal an invalid payload", () => {
    const userKey = generateKey();
    expect(() => sealItem(userKey, USER, uuidv7(), { ...login, name: "" })).toThrow();
  });
});

describe("folder names", () => {
  test("round-trip and are bound to the folder id", () => {
    const userKey = generateKey();
    const folderId = uuidv7();
    const blob = sealFolderName(userKey, USER, folderId, "Work/Servers");
    expect(openFolderName(userKey, USER, folderId, blob)).toBe("Work/Servers");
    expect(() => openFolderName(userKey, USER, uuidv7(), blob)).toThrow(CryptoError);
  });
});
