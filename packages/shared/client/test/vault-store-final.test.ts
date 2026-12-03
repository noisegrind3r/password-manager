import { deriveLoginKeys, toBase64, unlockAccount } from "@pm/crypto";
import { describe, expect, test, vi } from "vitest";
import {
  createApiClient,
  memoryTokenStore,
  NotLockedError,
  UnlockInProgressError,
  type VaultItem,
  VaultLockedError,
  type VaultStore,
} from "../src/index";
import {
  currentCode,
  DEVICE,
  enableTotp,
  loginPayload,
  makeClient,
  signedInClient,
  useServer,
} from "./helpers";

const env = useServer();

const unlocked = (store: VaultStore) => {
  const snap = store.getSnapshot();
  if (snap.state !== "unlocked") throw new Error(`expected unlocked, got ${snap.state}`);
  return snap;
};

/** A latch the gated fetches below wait on. */
function gate() {
  let open: () => void = () => {};
  const promise = new Promise<void>((r) => {
    open = r;
  });
  return { promise, open };
}

const tick = (ms = 100) => new Promise((r) => setTimeout(r, ms));

/** Records every request (method + path) the client sends. */
function recording() {
  const sent: string[] = [];
  const fetchFn: typeof fetch = (input, init) => {
    sent.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
    return fetch(input, init);
  };
  return { sent, fetchFn };
}

async function isRevoked(token: string): Promise<boolean> {
  const probe = createApiClient({
    baseUrl: env.server.baseUrl,
    tokenStore: memoryTokenStore(token),
  });
  return probe.account().then(
    () => false,
    (e: unknown) => (e as { code?: string }).code === "session_expired",
  );
}

/** A user with TOTP enabled; returns its credentials and secret. */
async function totpUser() {
  const setup = await signedInClient(env);
  const { secret } = await enableTotp(setup.api, env.serverClock);
  await setup.store.signOut();
  return { email: setup.email, password: setup.password, secret };
}

describe("F1/F5: tokens are adopted only by a current sign-in", () => {
  test("a superseded password sign-in logs out the token it received and stores nothing", async () => {
    const a = await signedInClient(env);
    await a.store.signOut();
    let held: Promise<void> | null = null;
    let received: string | null = null;
    const gated: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (String(input).includes("/auth/login") && held) {
        received = ((await response.clone().json()) as { sessionToken: string }).sessionToken;
        await held;
      }
      return response;
    };
    const client = makeClient(env, { fetch: gated });
    const latch = gate();
    held = latch.promise;
    const signingIn = client.store.signIn(a.email, a.password, DEVICE).catch((e: unknown) => e);
    await tick();
    client.store.cancelSignIn();
    latch.open();
    expect(await signingIn).toBeInstanceOf(VaultLockedError);
    expect(client.tokens.get()).toBeNull();
    expect(client.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(received).not.toBeNull();
    expect(await isRevoked(received ?? "")).toBe(true);
  });
});

describe("F2: a session replaced from outside", () => {
  test("another tab signing in with a different token: no request is sent, the store locks", async () => {
    const { sent, fetchFn } = recording();
    const a = await signedInClient(env, { fetch: fetchFn });
    const other = await signedInClient(env, { email: a.email, register: false });
    a.tokens.set(other.tokens.get());
    sent.length = 0;
    await expect(a.store.createItem(loginPayload("x"))).rejects.toBeInstanceOf(VaultLockedError);
    expect(sent).toEqual([]);
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "manual" });
    expect(a.tokens.get()).toBe(other.tokens.get());
    // the same user unlocks over the other tab's session
    await a.store.unlock(a.password);
    expect(a.store.getSnapshot().state).toBe("unlocked");
  });

  test("another tab signing out: sync sends nothing and the store signs out", async () => {
    const { sent, fetchFn } = recording();
    const a = await signedInClient(env, { fetch: fetchFn });
    a.tokens.set(null);
    sent.length = 0;
    await a.store.sync();
    expect(sent).toEqual([]);
    expect(a.store.getSnapshot()).toEqual({ state: "signed-out" });
  });

  test("a stale session_expired from an old token does not tear down a fresh session", async () => {
    let held: Promise<void> | null = null;
    const gated: typeof fetch = async (input, init) => {
      const wait = init?.method === "POST" && String(input).endsWith("/items") ? held : null;
      if (wait) await wait; // held before it reaches the server
      return fetch(input, init);
    };
    const a = await signedInClient(env, { fetch: gated });
    const latch = gate();
    held = latch.promise;
    const creating = a.store.createItem(loginPayload("old session")).catch((e: unknown) => e);
    await tick();
    held = null;
    await a.store.signOut(); // revokes the token the held request carries
    await a.store.signIn(a.email, a.password, DEVICE);
    const fresh = a.tokens.get();
    latch.open();
    expect(await creating).toMatchObject({ code: "session_expired" });
    expect(a.store.getSnapshot().state).toBe("unlocked");
    expect(a.tokens.get()).toBe(fresh);
    await a.store.sync();
    expect(a.store.getSnapshot().state).toBe("unlocked");
  });
});

describe("F3: signOut", () => {
  test("is signed-out immediately, and a sign-in during the logout request survives", async () => {
    let held: Promise<void> | null = null;
    const gated: typeof fetch = async (input, init) => {
      const wait = String(input).endsWith("/auth/logout") ? held : null;
      if (wait) await wait;
      return fetch(input, init);
    };
    const a = await signedInClient(env, { fetch: gated });
    const oldToken = a.tokens.get() ?? "";
    const latch = gate();
    held = latch.promise;
    const signingOut = a.store.signOut();
    expect(a.store.getSnapshot()).toEqual({ state: "signed-out" });
    held = null;
    await a.store.signIn(a.email, a.password, DEVICE);
    const fresh = a.tokens.get();
    latch.open();
    await signingOut;
    expect(a.store.getSnapshot().state).toBe("unlocked");
    expect(a.tokens.get()).toBe(fresh);
    expect(fresh).not.toBe(oldToken);
    expect(await isRevoked(oldToken)).toBe(true);
  });
});

describe("F4-F7: pending two-factor sign-in", () => {
  test("cancelSignIn during completeTwoFactor: no unlock, no restored key, token revoked", async () => {
    const user = await totpUser();
    let held: Promise<void> | null = null;
    let received: string | null = null;
    const gated: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (String(input).endsWith("/auth/2fa") && held && response.ok) {
        received = ((await response.clone().json()) as { sessionToken: string }).sessionToken;
        await held;
      }
      return response;
    };
    const client = makeClient(env, { fetch: gated });
    const result = await client.store.signIn(user.email, user.password, DEVICE);
    if (result.status !== "two_factor_required") throw new Error("expected 2FA");
    expect(client.store.isSignInPending()).toBe(true);
    const latch = gate();
    held = latch.promise;
    const completing = client.store
      .completeTwoFactor(result.challengeToken, {
        method: "totp",
        code: await currentCode(user.secret, env.serverClock),
      })
      .catch((e: unknown) => e);
    await tick();
    expect(client.store.isSignInPending()).toBe(true);
    client.store.cancelSignIn();
    expect(client.store.isSignInPending()).toBe(false);
    latch.open();
    expect(await completing).toBeInstanceOf(VaultLockedError);
    expect(client.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(client.tokens.get()).toBeNull();
    expect(client.store.isSignInPending()).toBe(false);
    await expect(
      client.store.completeTwoFactor(result.challengeToken, { method: "totp", code: "000000" }),
    ).rejects.toThrow("no sign-in is in progress");
    expect(await isRevoked(received ?? "")).toBe(true);
  });

  test("the pending key expires 5 minutes after the challenge", async () => {
    const user = await totpUser();
    const client = makeClient(env);
    const result = await client.store.signIn(user.email, user.password, DEVICE);
    if (result.status !== "two_factor_required") throw new Error("expected 2FA");
    client.clock.advance(4 * 60_000);
    expect(client.store.isSignInPending()).toBe(true);
    client.clock.advance(60_000);
    expect(client.store.isSignInPending()).toBe(false);
    await expect(
      client.store.completeTwoFactor(result.challengeToken, {
        method: "totp",
        code: await currentCode(user.secret, env.serverClock),
      }),
    ).rejects.toThrow("no sign-in is in progress");
  });

  test("isSignInPending is false before sign-in and after a completed one", async () => {
    const user = await totpUser();
    const client = makeClient(env);
    expect(client.store.isSignInPending()).toBe(false);
    const result = await client.store.signIn(user.email, user.password, DEVICE);
    if (result.status !== "two_factor_required") throw new Error("expected 2FA");
    expect(client.store.isSignInPending()).toBe(true);
    await client.store.completeTwoFactor(result.challengeToken, {
      method: "totp",
      code: await currentCode(user.secret, env.serverClock),
    });
    expect(client.store.isSignInPending()).toBe(false);
    expect(client.store.getSnapshot().state).toBe("unlocked");
  });
});

describe("F8: auto-lock from the last activity", () => {
  test("a settings change re-arms from the last activity, not from now", async () => {
    const a = await signedInClient(env);
    a.clock.advance(10 * 60_000);
    await a.store.updateSettings({ defaultUriMatch: "domain", lockTimeoutMinutes: 12 });
    expect(a.store.getSnapshot().state).toBe("unlocked");
    a.clock.advance(2 * 60_000);
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "timeout" });
  });

  test("a settings change that puts the deadline in the past locks at once", async () => {
    const a = await signedInClient(env);
    a.clock.advance(10 * 60_000);
    await a.store.updateSettings({ defaultUriMatch: "domain", lockTimeoutMinutes: 5 });
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "timeout" });
  });

  test("the periodic sync locks instead of syncing once the deadline passed", async () => {
    const { sent, fetchFn } = recording();
    const a = await signedInClient(env, { fetch: fetchFn });
    a.clock.jump(16 * 60_000); // asleep: no timer fired
    sent.length = 0;
    a.clock.advance(0); // the overdue sync interval fires first
    await tick();
    expect(sent.filter((r) => r.includes("/sync"))).toEqual([]);
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "timeout" });
  });
});

describe("F9: no key material on the store object", () => {
  test("JSON.stringify and Object.keys of an unlocked store show no keys", async () => {
    const a = await signedInClient(env);
    const { account } = await a.api.sync();
    const { encKey } = deriveLoginKeys(a.password, account.kdfSalt, account.kdfParams);
    const keys = unlockAccount(encKey, account);
    const json = JSON.stringify(a.store);
    for (const bytes of [keys.userKey, keys.privateKey]) {
      expect(json).not.toContain(JSON.stringify(bytes));
      expect(json).not.toContain(toBase64(bytes));
      expect(json).not.toContain(JSON.stringify(Array.from(bytes)).slice(1, -1));
    }
    expect(json).not.toMatch(/userKey|privateKey|session/i);
    expect(Object.keys(a.store).sort()).toEqual(["api", "auth", "getSnapshot", "subscribe"]);
  });

  test("a pending two-factor key is not visible either", async () => {
    const user = await totpUser();
    const client = makeClient(env);
    const result = await client.store.signIn(user.email, user.password, DEVICE);
    if (result.status !== "two_factor_required") throw new Error("expected 2FA");
    const pre = await client.api.prelogin(user.email);
    const { encKey } = deriveLoginKeys(user.password, pre.kdfSalt, pre.kdfParams);
    const json = JSON.stringify(client.store);
    expect(json).not.toContain(JSON.stringify(encKey));
    expect(json).not.toContain(JSON.stringify(Array.from(encKey)).slice(1, -1));
    expect(json).not.toMatch(/pending|encKey/i);
    expect(Object.keys(client.store).sort()).toEqual(["api", "auth", "getSnapshot", "subscribe"]);
  });
});

describe("F12: typed errors and degraded sync", () => {
  test("unlock reports NotLockedError and UnlockInProgressError", async () => {
    const a = await signedInClient(env);
    await expect(a.store.unlock(a.password)).rejects.toBeInstanceOf(NotLockedError);
    a.store.lock();
    const results = await Promise.allSettled([
      a.store.unlock(a.password),
      a.store.unlock(a.password),
    ]);
    const rejected = results.find((r) => r.status === "rejected");
    expect(rejected?.status === "rejected" && rejected.reason).toBeInstanceOf(
      UnlockInProgressError,
    );
  });

  test("a 5xx answer to sync marks the store offline without throwing", async () => {
    let failing = false;
    const flaky: typeof fetch = (input, init) =>
      failing && String(input).includes("/sync")
        ? Promise.resolve(
            new Response(JSON.stringify({ status: 503, code: "internal_error", title: "down" }), {
              status: 503,
            }),
          )
        : fetch(input, init);
    const a = await signedInClient(env, { fetch: flaky });
    failing = true;
    await expect(a.store.sync()).resolves.toBeUndefined();
    expect(unlocked(a.store).online).toBe(false);
    failing = false;
    await a.store.sync();
    expect(unlocked(a.store).online).toBe(true);
  });

  test("deleteFolder marks the folder deleted locally when the follow-up sync fails", async () => {
    let offline = false;
    const flaky: typeof fetch = (input, init) =>
      offline && String(input).includes("/sync")
        ? Promise.reject(new TypeError("offline"))
        : fetch(input, init);
    const a = await signedInClient(env, { fetch: flaky });
    const folder = await a.store.createFolder("Work");
    const item = await a.store.createItem(loginPayload("In folder"), folder.id);
    offline = true;
    await a.store.deleteFolder(folder.id);
    const snap = unlocked(a.store);
    expect(snap.online).toBe(false);
    expect(snap.folders.find((f) => f.id === folder.id)?.deletedAt).not.toBeNull();
    expect(snap.items.find((i) => i.id === item.id)?.folderId).toBeNull();
    offline = false;
    await a.store.sync();
    const after = unlocked(a.store);
    expect(after.folders.find((f) => f.id === folder.id)?.deletedAt).not.toBeNull();
    expect(after.items.find((i) => i.id === item.id)?.folderId).toBeNull();
  });
});

describe("F13: frozen snapshots", () => {
  test("the snapshot, its arrays and its items cannot be mutated", async () => {
    const a = await signedInClient(env);
    await a.store.createItem(loginPayload("Frozen"));
    const snap = unlocked(a.store);
    expect(Object.isFrozen(snap)).toBe(true);
    expect(Object.isFrozen(snap.items)).toBe(true);
    expect(Object.isFrozen(snap.folders)).toBe(true);
    expect(() => {
      (snap.items as VaultItem[]).push(snap.items[0] as VaultItem);
    }).toThrow(TypeError);
    expect(() => {
      (snap as { online: boolean }).online = false;
    }).toThrow(TypeError);
    expect(() => {
      (snap.items[0] as { folderId: string | null }).folderId = "x";
    }).toThrow(TypeError);
    expect(Object.isFrozen(a.store.getSnapshot())).toBe(true);
    a.store.lock();
    expect(Object.isFrozen(a.store.getSnapshot())).toBe(true);
  });
});

describe("F15: settings written during a sync", () => {
  test("a sync that started before updateSettings does not restore the old settings", async () => {
    let held: Promise<void> | null = null;
    const gated: typeof fetch = async (input, init) => {
      const wait = String(input).includes("/sync") ? held : null;
      const response = await fetch(input, init); // the server answers with the old settings
      if (wait) await wait;
      return response;
    };
    const a = await signedInClient(env, { fetch: gated });
    const latch = gate();
    held = latch.promise;
    const syncing = a.store.sync();
    await tick();
    held = null;
    await a.store.updateSettings({ defaultUriMatch: "host", lockTimeoutMinutes: 30 });
    latch.open();
    await syncing;
    expect(unlocked(a.store).settings).toEqual({ defaultUriMatch: "host", lockTimeoutMinutes: 30 });
    await a.store.sync();
    expect(unlocked(a.store).settings).toEqual({ defaultUriMatch: "host", lockTimeoutMinutes: 30 });
  });
});

describe("a sign-in over a stored token", () => {
  test("a password sign-in revokes the token it replaces", async () => {
    const a = await signedInClient(env);
    const old = a.tokens.get();
    if (!old) throw new Error("expected a stored token");
    a.store.lock();
    expect((await a.store.signIn(a.email, a.password, DEVICE)).status).toBe("ok");
    const current = a.tokens.get();
    expect(current).not.toBe(old);
    await vi.waitFor(async () => expect(await isRevoked(old)).toBe(true));
    expect(await isRevoked(current ?? "")).toBe(false);
  });

  test("a two-factor sign-in revokes the token it replaces", async () => {
    const user = await totpUser();
    const client = makeClient(env);
    const signIn = async () => {
      const result = await client.store.signIn(user.email, user.password, DEVICE);
      if (result.status !== "two_factor_required") throw new Error("expected 2FA");
      await client.store.completeTwoFactor(result.challengeToken, {
        method: "totp",
        code: await currentCode(user.secret, env.serverClock),
      });
    };
    await signIn();
    const old = client.tokens.get();
    if (!old) throw new Error("expected a stored token");
    client.store.lock();
    env.serverClock.now += 30_000; // a TOTP code is accepted once
    await signIn();
    expect(client.tokens.get()).not.toBe(old);
    await vi.waitFor(async () => expect(await isRevoked(old)).toBe(true));
  });
});
