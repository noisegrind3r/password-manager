import { describe, expect, test } from "vitest";
import {
  memoryTokenStore,
  memoryVaultCache,
  NetworkError,
  NotLockedError,
  VaultLockedError,
  WrongPasswordError,
} from "../src/index";
import { DEVICE, loginPayload, makeClient, signedInClient, useServer } from "./helpers";

const env = useServer();
type Store = import("../src/index").VaultStore;
const unlocked = (store: Store) => {
  const snap = store.getSnapshot();
  if (snap.state !== "unlocked") throw new Error(`expected unlocked, got ${snap.state}`);
  return snap;
};
/** Every request fails with a network error while `down.value` is true. */
const switchableFetch =
  (down: { value: boolean }): typeof fetch =>
  async (input, init) => {
    if (down.value) throw new TypeError("connection refused");
    return fetch(input, init);
  };

describe("encrypted cache", () => {
  test("holds ciphertext only and follows syncs; cleared on sign-out", async () => {
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache });
    await a.store.createItem(loginPayload("Cached", "cache-secret-1"));
    const saved = cache.load();
    expect(saved?.items).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain("cache-secret-1");
    expect(JSON.stringify(saved)).not.toContain("Cached");
    await a.store.signOut();
    expect(cache.load()).toBeNull();
  });

  test("unlocks from the cache when the server is unreachable; a wrong password still fails", async () => {
    const down = { value: false };
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache, fetch: switchableFetch(down) });
    await a.store.createItem(loginPayload("Offline item"));
    a.store.lock();
    down.value = true;
    await expect(a.store.unlock("wrong password")).rejects.toBeInstanceOf(WrongPasswordError);
    await a.store.unlock(a.password);
    const snap = unlocked(a.store);
    expect(snap.online).toBe(false);
    expect(snap.items.map((i) => (i.status === "ok" ? i.payload.name : null))).toEqual([
      "Offline item",
    ]);
  });

  test("without a cache, an unreachable server still fails the unlock", async () => {
    const down = { value: false };
    const a = await signedInClient(env, { fetch: switchableFetch(down) });
    a.store.lock();
    down.value = true;
    await expect(a.store.unlock(a.password)).rejects.toBeInstanceOf(NetworkError);
  });

  test("lock keeps the cache; purge removes the record from it", async () => {
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache });
    const item = await a.store.createItem(loginPayload("Doomed"));
    a.store.lock();
    expect(cache.load()?.items).toHaveLength(1);
    await a.store.unlock(a.password);
    await a.store.trashItem(item.id);
    await a.store.purgeItem(item.id);
    expect(cache.load()?.items).toHaveLength(0);
  });

  test("a delta sync merges into the cache", async () => {
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache });
    const b = makeClient(env, { tokens: a.tokens });
    await b.store.unlock(a.password);
    await b.store.createItem(loginPayload("From other client"));
    await a.store.sync();
    expect(cache.load()?.items).toHaveLength(1);
  });
});

describe("resume", () => {
  test("a fresh store resumes unlocked from the keys and the cache, as after a worker restart", async () => {
    const cache = memoryVaultCache();
    const tokens = memoryTokenStore();
    const a = await signedInClient(env, { cache, tokens });
    await a.store.createItem(loginPayload("Survives restart"));
    const keys = a.store.resumable();
    expect(keys).not.toBeNull();
    const restarted = makeClient(env, { cache, tokens });
    expect(restarted.store.getSnapshot().state).toBe("locked");
    if (!keys) throw new Error("no keys");
    await restarted.store.resume(keys);
    const snap = unlocked(restarted.store);
    expect(snap.items).toHaveLength(1);
  });

  test("refuses keys of another account and gives nothing after lock", async () => {
    const cacheA = memoryVaultCache();
    const a = await signedInClient(env, { cache: cacheA });
    const b = await signedInClient(env);
    const bKeys = b.store.resumable();
    if (!bKeys) throw new Error("no keys");
    a.store.lock();
    await expect(a.store.resume(bKeys)).rejects.toBeInstanceOf(VaultLockedError);
    expect(a.store.getSnapshot().state).toBe("locked");
    expect(a.store.resumable()).toBeNull();
  });

  test("resumable hands out copies", async () => {
    const a = await signedInClient(env);
    const keys = a.store.resumable();
    if (!keys) throw new Error("no keys");
    keys.userKey.fill(0);
    const again = a.store.resumable();
    expect(again?.userKey.some((b) => b !== 0)).toBe(true);
  });
});

describe("timers", () => {
  test("autoLock: false never locks on inactivity", async () => {
    const a = await signedInClient(env, { autoLock: false });
    a.clock.advance(24 * 60 * 60_000);
    a.store.touch();
    expect(a.store.getSnapshot().state).toBe("unlocked");
  });

  test("syncIntervalMs: 0 creates no periodic sync", async () => {
    const a = await signedInClient(env, { syncIntervalMs: 0 });
    const spy: number[] = [];
    const original = a.clock.setInterval;
    a.clock.setInterval = (fn, ms) => {
      spy.push(ms);
      return original(fn, ms);
    };
    a.store.lock();
    await a.store.unlock(a.password);
    expect(spy).toEqual([]);
  });
});

describe("cache edge cases", () => {
  test("a 5xx from the server also falls back to the cache", async () => {
    const down = { value: false };
    const flaky: typeof fetch = async (input, init) =>
      down.value
        ? new Response(JSON.stringify({ status: 503, code: "internal_error", title: "down" }), {
            status: 503,
            headers: { "content-type": "application/json" },
          })
        : fetch(input, init);
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache, fetch: flaky });
    a.store.lock();
    down.value = true;
    await a.store.unlock(a.password);
    expect(unlocked(a.store).online).toBe(false);
  });

  test("a sign-in with the server down never goes offline", async () => {
    const down = { value: false };
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache, fetch: switchableFetch(down) });
    a.store.lock();
    down.value = true;
    await expect(a.store.signIn(a.email, a.password, DEVICE)).rejects.toBeInstanceOf(NetworkError);
    expect(a.store.getSnapshot().state).not.toBe("unlocked");
  });

  test("a new sign-in clears the previous account's cache before opening", async () => {
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache });
    await a.store.createItem(loginPayload("Old account"));
    const b = await signedInClient(env);
    await a.store.signIn(b.email, b.password, DEVICE);
    expect(cache.load()?.email).toBe(b.email);
    expect(cache.load()?.items).toHaveLength(0);
  });

  test("resume: unlocked store, no cache and no token are refused", async () => {
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache });
    const keys = a.store.resumable();
    if (!keys) throw new Error("no keys");
    await expect(a.store.resume(keys)).rejects.toBeInstanceOf(NotLockedError);

    const noCache = makeClient(env, { tokens: a.tokens });
    await expect(noCache.store.resume(keys)).rejects.toBeInstanceOf(VaultLockedError);

    const tokens = memoryTokenStore();
    const b = await signedInClient(env, { cache, tokens });
    const bKeys = b.store.resumable();
    if (!bKeys) throw new Error("no keys");
    b.store.lock();
    tokens.set(null); // the token vanished while locked
    await expect(b.store.resume(bKeys)).rejects.toBeInstanceOf(VaultLockedError);
  });

  test("the caller wiping its own key arrays after resume leaves the store working", async () => {
    const cache = memoryVaultCache();
    const tokens = memoryTokenStore();
    const a = await signedInClient(env, { cache, tokens });
    const keys = a.store.resumable();
    if (!keys) throw new Error("no keys");
    const restarted = makeClient(env, { cache, tokens });
    await restarted.store.resume(keys);
    keys.userKey.fill(0);
    keys.privateKey.fill(0);
    await restarted.store.createItem(loginPayload("After wipe"));
    expect(unlocked(restarted.store).items).toHaveLength(1);
  });

  test("a throwing subscriber does not leave the unlocked session with wiped keys", async () => {
    const cache = memoryVaultCache();
    const tokens = memoryTokenStore();
    const a = await signedInClient(env, { cache, tokens });
    const keys = a.store.resumable();
    if (!keys) throw new Error("no keys");
    for (const open of ["unlock", "resume"] as const) {
      const c = makeClient(env, { cache, tokens });
      c.store.subscribe(() => {
        if (c.store.getSnapshot().state === "unlocked") throw new Error("subscriber failed");
      });
      if (open === "unlock") await expect(c.store.unlock(a.password)).rejects.toThrow("subscriber");
      else await expect(c.store.resume(keys)).rejects.toThrow("subscriber");
      expect(c.store.resumable()?.userKey.some((b) => b !== 0)).toBe(true);
    }
  });
});

describe("password change and the cache", () => {
  test("after changePassword the cache unlocks with the new password only", async () => {
    const down = { value: false };
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache, fetch: switchableFetch(down) });
    await a.store.changePassword("a brand new password 2");
    await a.store.sync();
    a.store.lock();
    down.value = true;
    await expect(a.store.unlock(a.password)).rejects.toBeInstanceOf(WrongPasswordError);
    await a.store.unlock("a brand new password 2");
    expect(unlocked(a.store).online).toBe(false);
  });

  test("a password change from another client leaves no cache after the sync", async () => {
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache });
    const b = makeClient(env, { tokens: a.tokens });
    await b.store.unlock(a.password);
    await b.store.changePassword("another new password 3");
    await a.store.sync();
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "password-changed" });
    expect(cache.load()).toBeNull();
  });
});
