import { describe, expect, test } from "vitest";
import { openStorage } from "../src/background/storage";
import { fakeStorageArea } from "./fake-chrome";

describe("openStorage", () => {
  test("restricts session storage to trusted contexts and mirrors local values", async () => {
    const local = fakeStorageArea({ serverUrl: "https://pm.example", token: "t1" });
    const session = fakeStorageArea();
    const storage = await openStorage({ local, session });
    expect(session.accessLevelCalls).toEqual([{ accessLevel: "TRUSTED_CONTEXTS" }]);
    expect(storage.serverUrl()).toBe("https://pm.example");
    expect(storage.tokens.get()).toBe("t1");
    storage.tokens.set("t2");
    expect(storage.tokens.get()).toBe("t2");
    await storage.flush();
    expect(local.data.token).toBe("t2");
  });

  test("keys live in session storage only; clearAccount keeps the server", async () => {
    const local = fakeStorageArea({ serverUrl: "https://pm.example", token: "t1" });
    const session = fakeStorageArea();
    const storage = await openStorage({ local, session });
    await storage.saveKeys({ userKey: "u", publicKey: "p", privateKey: "k" });
    expect(session.data.keys).toEqual({ userKey: "u", publicKey: "p", privateKey: "k" });
    expect(local.data.keys).toBeUndefined();
    await storage.clearKeys();
    expect(await storage.loadKeys()).toBeNull();
    await storage.clearAccount();
    expect(local.data).toEqual({ serverUrl: "https://pm.example" });
  });
});

const KEYS = { userKey: "dXNlcg==", publicKey: "cHVi", privateKey: "cHJpdmF0ZQ==" };

const VAULT = {
  userId: "u1",
  email: "alice@example.com",
  role: "user",
  account: {
    kdfSalt: "c2FsdA==",
    kdfParams: { memLimit: 1, opsLimit: 1 },
    protectedUserKey: "a2V5",
    encryptedPrivateKey: "cHJpdg==",
    publicKey: "cHVi",
    settings: { lockTimeoutMinutes: 15 },
  },
  revision: 3,
  items: [],
  folders: [],
} as const;

describe("openStorage writes", () => {
  test("a clear queued behind a slow save leaves nothing on disk", async () => {
    const local = fakeStorageArea();
    const slowSet = local.set.bind(local);
    local.set = (items) => new Promise((resolve) => setTimeout(() => resolve(slowSet(items)), 20));
    const storage = await openStorage({ local, session: fakeStorageArea() });
    storage.cache.save(structuredClone(VAULT) as never);
    storage.tokens.set("t1");
    storage.cache.clear();
    storage.tokens.set(null);
    expect(storage.cache.load()).toBeNull();
    await storage.flush();
    expect(local.data).toEqual({});
  });

  test("a rejected write neither escapes nor blocks the next one", async () => {
    const local = fakeStorageArea();
    const realSet = local.set.bind(local);
    let calls = 0;
    local.set = (items) => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error("quota")) : realSet(items);
    };
    const storage = await openStorage({ local, session: fakeStorageArea() });
    storage.tokens.set("t1");
    storage.tokens.set("t2");
    expect(storage.tokens.get()).toBe("t2");
    await storage.flush();
    // let any unhandled rejection surface before the test ends
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(local.data.token).toBe("t2");
  });
});

describe("openStorage read-back", () => {
  test("keys are returned only when all three are non-empty base64 strings", async () => {
    for (const keys of [
      { ...KEYS, userKey: "" },
      { ...KEYS, privateKey: "not base64!" },
      { userKey: KEYS.userKey, publicKey: KEYS.publicKey },
      "keys",
      { ...KEYS, publicKey: 7 },
    ]) {
      const storage = await openStorage({
        local: fakeStorageArea(),
        session: fakeStorageArea({ keys }),
      });
      expect(await storage.loadKeys()).toBeNull();
    }
    const storage = await openStorage({
      local: fakeStorageArea(),
      session: fakeStorageArea({ keys: KEYS }),
    });
    expect(await storage.loadKeys()).toEqual(KEYS);
  });

  test("a structurally broken cached vault reads back as null", async () => {
    for (const cache of [
      "vault",
      { ...VAULT, items: "none" },
      { ...VAULT, revision: "3" },
      { ...VAULT, account: null },
      { email: "alice@example.com" },
    ]) {
      const storage = await openStorage({
        local: fakeStorageArea({ cache }),
        session: fakeStorageArea(),
      });
      expect(storage.cache.load()).toBeNull();
    }
    const storage = await openStorage({
      local: fakeStorageArea({ cache: VAULT }),
      session: fakeStorageArea(),
    });
    expect(storage.cache.load()).toEqual(VAULT);
  });
});
