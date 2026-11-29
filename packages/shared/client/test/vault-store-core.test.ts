import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { memoryTokenStore, VaultLockedError, WrongPasswordError } from "../src/index";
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
const unlocked = (snapshot: ReturnType<import("../src/index").VaultStore["getSnapshot"]>) => {
  if (snapshot.state !== "unlocked") throw new Error(`expected unlocked, got ${snapshot.state}`);
  return snapshot;
};

describe("VaultStore states", () => {
  test("starts signed-out without a token and locked with one", () => {
    expect(makeClient(env).store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(makeClient(env, { tokens: memoryTokenStore("t") }).store.getSnapshot()).toEqual({
      state: "locked",
    });
  });

  test("signIn unlocks and notifies subscribers", async () => {
    const client = makeClient(env);
    let notified = 0;
    client.store.subscribe(() => {
      notified += 1;
    });
    const email = "alice@example.com";
    await client.auth.register(
      email,
      "correct horse battery staple 1",
      await env.server.createInvite(),
    );
    expect(
      (await client.store.signIn(email, "correct horse battery staple 1", DEVICE)).status,
    ).toBe("ok");
    const snap = unlocked(client.store.getSnapshot());
    expect(snap).toMatchObject({ email, role: "user", items: [], folders: [], online: true });
    expect(notified).toBeGreaterThan(0);
  });

  test("lock forgets the vault; unlock with the right password restores it", async () => {
    const client = await signedInClient(env);
    await client.store.createItem(loginPayload("Mail"));
    client.store.lock();
    expect(client.store.getSnapshot()).toEqual({ state: "locked", reason: "manual" });
    await expect(client.store.createItem(loginPayload("x"))).rejects.toBeInstanceOf(
      VaultLockedError,
    );
    await expect(client.store.unlock("not the password")).rejects.toBeInstanceOf(
      WrongPasswordError,
    );
    expect(client.store.getSnapshot().state).toBe("locked");
    await client.store.unlock(client.password);
    const snap = unlocked(client.store.getSnapshot());
    expect(snap.items.map((i) => (i.status === "ok" ? i.payload.name : null))).toEqual(["Mail"]);
  });

  test("a new store over the same token (page reload) starts locked and unlocks", async () => {
    const first = await signedInClient(env);
    const reloaded = makeClient(env, { tokens: first.tokens });
    expect(reloaded.store.getSnapshot().state).toBe("locked");
    await reloaded.store.unlock(first.password);
    expect(reloaded.store.getSnapshot().state).toBe("unlocked");
  });

  test("signOut revokes the session and forgets everything", async () => {
    const client = await signedInClient(env);
    await client.store.signOut();
    expect(client.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(client.tokens.get()).toBeNull();
  });
});

describe("sign-in with a second factor", () => {
  test("keeps the pending sign-in after a wrong second-factor code", async () => {
    const setupClient = await signedInClient(env);
    const { secret } = await enableTotp(setupClient.api, env.serverClock);
    const client = makeClient(env);
    const result = await client.store.signIn(setupClient.email, setupClient.password, DEVICE);
    if (result.status !== "two_factor_required") throw new Error("expected 2FA");
    expect(client.store.getSnapshot().state).toBe("signed-out");
    const good = await currentCode(secret, env.serverClock);
    const bad = good === "000000" ? "111111" : "000000";
    await expect(
      client.store.completeTwoFactor(result.challengeToken, { method: "totp", code: bad }),
    ).rejects.toMatchObject({ code: "invalid_two_factor" });
    await client.store.completeTwoFactor(result.challengeToken, { method: "totp", code: good });
    expect(client.store.getSnapshot().state).toBe("unlocked");
  });
});

describe("synchronisation", () => {
  test("picks up items created on another device", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    await b.store.createItem(loginPayload("From B"));
    await a.store.sync();
    const names = unlocked(a.store.getSnapshot()).items.map((i) =>
      i.status === "ok" ? i.payload.name : null,
    );
    expect(names).toEqual(["From B"]);
  });

  test("own writes do not skip changes made elsewhere", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    await b.store.createItem(loginPayload("B first"));
    await a.store.createItem(loginPayload("A second"));
    expect(unlocked(a.store.getSnapshot()).revision).toBe(0);
    await a.store.sync();
    const names = unlocked(a.store.getSnapshot())
      .items.map((i) => (i.status === "ok" ? i.payload.name : ""))
      .sort();
    expect(names).toEqual(["A second", "B first"]);
    expect(unlocked(a.store.getSnapshot()).revision).toBe(2);
  });

  test("periodic sync runs every 5 minutes while unlocked", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    await b.store.createItem(loginPayload("Later"));
    a.clock.advance(5 * 60_000);
    await waitFor(() => unlocked(a.store.getSnapshot()).items.length === 1);
  });

  test("marks the store offline on network errors and recovers", async () => {
    let offline = false;
    const flakyFetch: typeof fetch = (input, init) =>
      offline ? Promise.reject(new TypeError("offline")) : fetch(input, init);
    const a = await signedInClient(env, { fetch: flakyFetch });
    await a.store.createItem(loginPayload("Kept"));
    offline = true;
    await a.store.sync();
    expect(unlocked(a.store.getSnapshot())).toMatchObject({ online: false });
    expect(unlocked(a.store.getSnapshot()).items).toHaveLength(1);
    offline = false;
    await a.store.sync();
    expect(unlocked(a.store.getSnapshot()).online).toBe(true);
  });

  test("signs out when the session is revoked on the server", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const sessions = await b.api.sessions();
    const other = sessions.find((s) => !s.current);
    await b.api.revokeSession(other?.id ?? "");
    await expect(a.store.sync()).rejects.toMatchObject({ code: "session_expired" });
    expect(a.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(a.tokens.get()).toBeNull();
  });

  test("an item that cannot be decrypted is shown as corrupt without breaking the rest", async () => {
    const a = await signedInClient(env);
    await a.store.createItem(loginPayload("Fine"));
    const blob = (n: number) => randomBytes(n).toString("base64");
    await a.api.createItem({
      id: crypto.randomUUID(),
      type: "login",
      folderId: null,
      encryptedItemKey: blob(73),
      encryptedData: blob(200),
    });
    await a.store.sync();
    const statuses = unlocked(a.store.getSnapshot())
      .items.map((i) => i.status)
      .sort();
    expect(statuses).toEqual(["corrupt", "ok"]);
  });
});

describe("auto-lock", () => {
  test("locks after the configured idle time; touch() postpones it", async () => {
    const a = await signedInClient(env);
    a.clock.advance(14 * 60_000);
    a.store.touch();
    a.clock.advance(14 * 60_000);
    expect(a.store.getSnapshot().state).toBe("unlocked");
    a.clock.advance(2 * 60_000);
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "timeout" });
  });
});

describe("concurrency", () => {
  test("lock() while a two-factor sign-in waits keeps it pending", async () => {
    const setup = await signedInClient(env);
    const { secret } = await enableTotp(setup.api, env.serverClock);
    const store = makeClient(env).store;
    const result = await store.signIn(setup.email, setup.password, DEVICE);
    if (result.status !== "two_factor_required") throw new Error("expected a challenge");
    store.lock("timeout");
    expect(store.isSignInPending()).toBe(true);
    const code = await currentCode(secret, env.serverClock);
    await store.completeTwoFactor(result.challengeToken, { method: "totp", code });
    expect(store.getSnapshot().state).toBe("unlocked");
  });

  test("lock() during an unlock still aborts it", async () => {
    const a = await signedInClient(env);
    a.store.lock();
    const unlocking = a.store.unlock(a.password);
    a.store.lock("timeout");
    await unlocking.catch(() => {});
    expect(a.store.getSnapshot().state).toBe("locked");
  });

  test("concurrent unlocks yield one session and no sync after lock", async () => {
    let requests = 0;
    const counting: typeof fetch = (input, init) => {
      requests += 1;
      return fetch(input, init);
    };
    const a = await signedInClient(env, { fetch: counting });
    a.store.lock();
    const results = await Promise.allSettled([
      a.store.unlock(a.password),
      a.store.unlock(a.password),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(a.store.getSnapshot().state).toBe("unlocked");
    a.store.lock();
    const before = requests;
    a.clock.advance(5 * 60_000);
    await new Promise((r) => setTimeout(r, 100));
    expect(requests).toBe(before);
  });

  test("signOut during an unlock ends signed-out and stays inert", async () => {
    const a = await signedInClient(env);
    a.store.lock();
    const unlocking = a.store.unlock(a.password);
    const signingOut = a.store.signOut();
    await Promise.allSettled([unlocking, signingOut]);
    expect(a.store.getSnapshot()).toEqual({ state: "signed-out" });
    a.store.lock();
    a.store.touch();
    expect(a.store.getSnapshot()).toEqual({ state: "signed-out" });
  });

  test("a full sync keeps unchanged items and drops purged ones", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const keep1 = await a.store.createItem(loginPayload("Keep 1"));
    const keep2 = await a.store.createItem(loginPayload("Keep 2"));
    const gone = await a.store.createItem(loginPayload("Gone"));
    await b.store.sync();
    await b.api.trashItem(gone.id);
    await b.api.purgeItem(gone.id);
    await a.store.sync();
    const ids = unlocked(a.store.getSnapshot())
      .items.map((i) => i.id)
      .sort();
    expect(ids).toEqual([keep1.id, keep2.id].sort());
  });

  test("a full sync response that predates a local write does not drop it", async () => {
    let held: Promise<void> | null = null;
    const gated: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      const gate = String(input).includes("/sync") ? held : null;
      if (gate) await gate;
      return response;
    };
    const a = await signedInClient(env, { fetch: gated });
    const b = await signedInClient(env, { email: a.email, register: false });
    const old = await a.store.createItem(loginPayload("Old"));
    const doomed = await b.store.createItem(loginPayload("Doomed"));
    await b.api.trashItem(doomed.id);
    await b.api.purgeItem(doomed.id);
    let release: () => void = () => {};
    const gateOpen = new Promise<void>((r) => {
      release = r;
    });
    held = gateOpen;
    const syncing = a.store.sync();
    await new Promise((r) => setTimeout(r, 100));
    held = null;
    const mine = await a.store.createItem(loginPayload("Mine"));
    release();
    await syncing;
    const ids = unlocked(a.store.getSnapshot())
      .items.map((i) => i.id)
      .sort();
    expect(ids).toEqual([old.id, mine.id].sort());
  });

  test("signOut during a delayed login cancels it", async () => {
    let held: Promise<void> | null = null;
    const gated: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      const gate = String(input).includes("/auth/login") ? held : null;
      if (gate) await gate;
      return response;
    };
    const a = await signedInClient(env);
    await a.store.signOut();
    const client = makeClient(env, { fetch: gated });
    let release: () => void = () => {};
    held = new Promise<void>((r) => {
      release = r;
    });
    const signingIn = client.store.signIn(a.email, a.password, DEVICE);
    const settled = signingIn.then(
      () => "resolved",
      (e: unknown) => (e instanceof VaultLockedError ? "locked" : "other"),
    );
    await new Promise((r) => setTimeout(r, 100));
    await client.store.signOut();
    release();
    expect(await settled).toBe("locked");
    expect(client.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(client.tokens.get()).toBeNull();
  });

  test("touch() locks when the deadline passed without the timer firing", async () => {
    const a = await signedInClient(env);
    a.clock.jump(16 * 60_000);
    a.store.touch();
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "timeout" });
  });
});

/** Polls until the condition holds (async sync started by a timer). */
async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}
