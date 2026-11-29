import { AuthService, createApiClient, memoryTokenStore, VaultStore } from "@pm/client";
import { startTestServer, type TestServer } from "@pm/server/testing";
import { parseTotpSecret, totpNow } from "@pm/vault";
import { afterEach, beforeEach, describe, expect, inject, test, vi } from "vitest";
import { type ControllerPorts, ExtensionController } from "../../src/background/controller";
import { openStorage } from "../../src/background/storage";
import { type FakeStorageArea, fakeStorageArea } from "../fake-chrome";

const PASSWORD = "correct horse battery staple 1";
const ITEM_PASSWORD = "pw-secret-1";
const TOTP_SECRET = "JBSWY3DPEHPK3PXP";
const TAB = { id: 7, url: "https://login.a.localhost/" };

type Env = { server: TestServer; serverClock: { now: number } };

/** A fresh server (and emptied database) for every test. */
function useServer(): Env {
  const env = {} as Env;
  beforeEach(async () => {
    env.serverClock = { now: Date.parse("2026-06-01T12:00:00.000Z") };
    env.server = await startTestServer({
      databaseUrl: inject("databaseUrl"),
      now: () => new Date(env.serverClock.now),
    });
  });
  afterEach(async () => {
    await env.server.close();
  });
  return env;
}

function plainClient(server: TestServer) {
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: server.baseUrl, tokenStore: tokens });
  const auth = new AuthService(api, tokens);
  const store = new VaultStore({ api, auth, tokens, syncIntervalMs: 0 });
  return { tokens, api, auth, store };
}

/** Registers a user, stores one login with a TOTP secret through a plain VaultStore, signs out. */
async function registerWithItem(server: TestServer): Promise<{ email: string; itemId: string }> {
  const email = `user-${crypto.randomUUID()}@example.com`;
  const client = plainClient(server);
  await client.auth.register(email, PASSWORD, await server.createInvite());
  const result = await client.store.signIn(email, PASSWORD, { name: "Vitest", type: "web" });
  if (result.status !== "ok") throw new Error("expected sign-in without 2FA");
  const item = await client.store.createItem({
    schemaVersion: 1,
    type: "login",
    name: "Mail",
    favorite: false,
    login: {
      username: "alice",
      password: ITEM_PASSWORD,
      uris: [{ uri: "https://login.a.localhost", match: "domain" }],
      totp: TOTP_SECRET,
    },
    passwordHistory: [],
  });
  await client.store.signOut();
  return { email, itemId: item.id };
}

function stubPorts(overrides: Partial<ControllerPorts> = {}) {
  return {
    fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
    now: () => Date.now(),
    activeTab: vi.fn(async () => TAB),
    copy: vi.fn(async (_text: string) => {}),
    clipboardDone: vi.fn(async (_seq: number) => {}),
    fill: vi.fn(async () => ({ ok: false as const, error: "not_fillable" as const })),
    fillGenerated: vi.fn(async () => ({ ok: false as const, error: "not_fillable" as const })),
    fillOtp: vi.fn(async () => ({ ok: false as const, error: "not_fillable" as const })),
    toContent: vi.fn(),
    toTab: vi.fn(),
    openPopup: vi.fn(async () => true),
    onUnlockedChange: vi.fn(),
    ...overrides,
  } satisfies ControllerPorts;
}

async function setup(env: Env, ports = stubPorts()) {
  const local = fakeStorageArea({ serverUrl: env.server.url });
  const session = fakeStorageArea();
  const storage = await openStorage({ local, session });
  const controller = await ExtensionController.create(storage, ports);
  return { local, session, storage, controller, ports };
}

function noPlaintext(area: FakeStorageArea) {
  const text = JSON.stringify(area.data);
  expect(text).not.toContain(ITEM_PASSWORD);
  expect(text).not.toContain(PASSWORD);
  expect(text).not.toContain(TOTP_SECRET);
}

describe("ExtensionController", () => {
  const env = useServer();

  test("signs in, survives a restart via session keys, and locks clean", async () => {
    const { email, itemId } = await registerWithItem(env.server);
    const { local, session, storage, controller: c1, ports } = await setup(env);
    expect(env.server.baseUrl).toBe(`${env.server.url}/api/v1`);

    expect(await c1.handle({ type: "signIn", email, password: PASSWORD })).toEqual({ ok: true });
    const state = (await c1.handle({ type: "getState" })) as { ok: true; state: unknown };
    expect(state).toMatchObject({
      ok: true,
      state: {
        view: "unlocked",
        email,
        online: true,
        serverUrl: env.server.url,
        matches: { thisSite: [itemId], sameDomain: [], domain: "a.localhost" },
        fillable: true,
        tabId: 7,
        items: [
          {
            id: itemId,
            type: "login",
            name: "Mail",
            username: "alice",
            uris: ["https://login.a.localhost"],
            hasPassword: true,
            hasTotp: true,
          },
        ],
      },
    });
    expect(JSON.stringify(state)).not.toContain(ITEM_PASSWORD);
    expect(ports.onUnlockedChange).toHaveBeenLastCalledWith(true, expect.any(Number));
    await storage.flush();
    expect(session.data.keys).toBeDefined();
    expect(local.data.keys).toBeUndefined();
    expect(local.data.token).toEqual(expect.any(String));
    expect(local.data.cache).toBeDefined();
    noPlaintext(local);
    noPlaintext(session);

    // a service-worker restart: fresh storage over the same areas, no password
    const ports2 = stubPorts();
    const c2 = await ExtensionController.create(await openStorage({ local, session }), ports2);
    expect(await c2.handle({ type: "getState" })).toMatchObject({
      ok: true,
      state: { view: "unlocked", email, matches: { thisSite: [itemId] } },
    });
    expect(ports2.onUnlockedChange).toHaveBeenLastCalledWith(true, expect.any(Number));

    expect(await c2.handle({ type: "lock" })).toEqual({ ok: true });
    expect(session.data.keys).toBeUndefined();
    expect(ports2.onUnlockedChange).toHaveBeenLastCalledWith(false, null);
    expect(await c2.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "locked", email },
    });
    expect(await c2.handle({ type: "reveal", id: itemId })).toEqual({ ok: false, error: "locked" });

    expect(await c2.handle({ type: "unlock", password: "wrong password" })).toEqual({
      ok: false,
      error: "wrong_password",
    });
    expect(await c2.handle({ type: "unlock", password: PASSWORD })).toEqual({ ok: true });
    expect(session.data.keys).toBeDefined();
    expect(await c2.handle({ type: "getSettings" })).toEqual({
      ok: true,
      serverUrl: env.server.url,
      email,
      lockTimeoutMinutes: expect.any(Number),
    });

    expect(await c2.handle({ type: "signOut" })).toEqual({ ok: true });
    expect(session.data.keys).toBeUndefined();
    expect(local.data).toEqual({ serverUrl: env.server.url });
    expect(await c2.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "signed-out", serverUrl: env.server.url },
    });
  });

  test("reveal and totpCode return values only for known ids", async () => {
    const { email, itemId } = await registerWithItem(env.server);
    const { controller: c, ports } = await setup(env);
    await c.handle({ type: "signIn", email, password: PASSWORD });

    const detail = await c.handle({ type: "getItem", id: itemId });
    expect(detail).toMatchObject({
      ok: true,
      item: { id: itemId, name: "Mail", username: "alice", hasTotp: true, notes: null },
    });
    expect(JSON.stringify(detail)).not.toContain(ITEM_PASSWORD);
    expect(JSON.stringify(detail)).not.toContain(TOTP_SECRET);

    expect(await c.handle({ type: "reveal", id: itemId })).toEqual({
      ok: true,
      password: ITEM_PASSWORD,
    });
    const now = Date.now();
    const totp = (await c.handle({ type: "totpCode", id: itemId })) as {
      code: string;
      secondsRemaining: number;
    };
    expect(totp).toEqual({
      ok: true,
      code: expect.stringMatching(/^\d{6}$/),
      secondsRemaining: expect.any(Number),
    });
    const expected = await totpNow(parseTotpSecret(TOTP_SECRET), now);
    if (expected.secondsRemaining > 1) expect(totp.code).toBe(expected.code);

    expect(await c.handle({ type: "copyField", id: itemId, field: "password" })).toEqual({
      ok: true,
    });
    expect(ports.copy).toHaveBeenLastCalledWith(ITEM_PASSWORD);
    await c.handle({ type: "copyField", id: itemId, field: "totp" });
    expect(ports.copy).toHaveBeenLastCalledWith(expect.stringMatching(/^\d{6}$/));
    await c.handle({ type: "copyText", text: "generated" });
    expect(ports.copy).toHaveBeenLastCalledWith("generated");

    expect(c.credentials(itemId)).toEqual({
      username: "alice",
      password: ITEM_PASSWORD,
      totp: TOTP_SECRET,
      uris: [{ uri: "https://login.a.localhost", match: "domain" }],
    });
    expect(c.items().map((i) => i.id)).toEqual([itemId]);

    const unknown = "00000000-0000-7000-8000-000000000000";
    for (const type of ["getItem", "reveal", "totpCode"] as const) {
      expect(await c.handle({ type, id: unknown })).toEqual({ ok: false, error: "not_found" });
    }
    expect(await c.handle({ type: "copyField", id: unknown, field: "username" })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(c.credentials(unknown)).toBeNull();
  });

  test("setServer rejects plain http to a remote host and unreachable servers", async () => {
    const empty = await ExtensionController.create(
      await openStorage({ local: fakeStorageArea(), session: fakeStorageArea() }),
      stubPorts(),
    );
    expect(await empty.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "setup" },
    });
    expect(empty.store).toBeNull();

    const { email } = await registerWithItem(env.server);
    const { local, session, storage, controller: c } = await setup(env);
    expect(await c.handle({ type: "setServer", url: "http://pm.example.com" })).toEqual({
      ok: false,
      error: "invalid_server",
    });
    expect(await c.handle({ type: "setServer", url: "not a url" })).toEqual({
      ok: false,
      error: "invalid_server",
    });
    expect(await c.handle({ type: "setServer", url: "https://127.0.0.1:1" })).toEqual({
      ok: false,
      error: "server_unreachable",
    });
    // reachable but not a password-manager health endpoint
    expect(await c.handle({ type: "setServer", url: `${env.server.baseUrl}/nope` })).toEqual({
      ok: false,
      error: "server_unreachable",
    });
    expect(storage.serverUrl()).toBe(env.server.url);

    // a valid change signs the current account out and keeps only the new server
    await c.handle({ type: "signIn", email, password: PASSWORD });
    const before = c.store;
    expect(await c.handle({ type: "setServer", url: ` ${env.server.url}/ ` })).toEqual({
      ok: true,
    });
    expect(c.store).not.toBe(before);
    await storage.flush();
    expect(local.data).toEqual({ serverUrl: env.server.url });
    expect(session.data.keys).toBeUndefined();
    expect(await c.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "signed-out", serverUrl: env.server.url },
    });

    expect(await empty.handle({ type: "setServer", url: env.server.url })).toEqual({ ok: true });
    expect(await empty.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "signed-out", serverUrl: env.server.url },
    });
  });

  test("a revoked session signs out and clears the cached vault", async () => {
    const { email } = await registerWithItem(env.server);
    const { local, session, storage, controller: c, ports } = await setup(env);
    await c.handle({ type: "signIn", email, password: PASSWORD });
    await storage.flush();
    expect(local.data.cache).toBeDefined();

    const other = plainClient(env.server);
    await other.store.signIn(email, PASSWORD, { name: "Vitest", type: "web" });
    const sessions = await other.api.sessions();
    const extension = sessions.find((s) => s.deviceType === "extension");
    expect(extension).toMatchObject({ deviceName: "Chrome", current: false });
    await other.api.revokeSession(extension?.id ?? "");

    // the popup gets the cached list at once; the background sync then finds the revocation
    expect(await c.handle({ type: "getState" })).toMatchObject({
      ok: true,
      state: { view: "unlocked", syncing: true },
    });
    await vi.waitFor(async () =>
      expect(await c.handle({ type: "getState" })).toEqual({
        ok: true,
        state: { view: "signed-out", serverUrl: env.server.url },
      }),
    );
    await storage.flush();
    expect(local.data.cache).toBeUndefined();
    expect(local.data.token).toBeUndefined();
    expect(session.data.keys).toBeUndefined();
    expect(ports.onUnlockedChange).toHaveBeenLastCalledWith(false, null);
  });

  test("getState answers from the cache while a slow sync is still running, and ping is inert", async () => {
    const { email, itemId } = await registerWithItem(env.server);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let slow = false;
    const clock = { now: Date.now() };
    const ports = stubPorts({
      now: () => clock.now,
      fetch: async (input, init) => {
        if (slow && String(input).includes("/sync")) await gate;
        return fetch(input, init);
      },
    });
    const { controller: c } = await setup(env, ports);
    await c.handle({ type: "signIn", email, password: PASSWORD });

    slow = true;
    const reply = await c.handle({ type: "getState" });
    expect(reply).toMatchObject({
      ok: true,
      state: { view: "unlocked", syncing: true, items: [{ id: itemId }] },
    });
    expect(await c.handle({ type: "ping" })).toEqual({ ok: true });

    release();
    clock.now += 100; // the follow-up asks do not start another sync
    await vi.waitFor(async () =>
      expect(await c.handle({ type: "getState" })).toMatchObject({
        state: { view: "unlocked", syncing: false },
      }),
    );
  });

  test("setServer during or right after a background sync lets the next sync start at once", async () => {
    const { email } = await registerWithItem(env.server);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let slow = false;
    let syncs = 0;
    let slowDone: Promise<unknown> = Promise.resolve();
    const clock = { now: Date.now() };
    const ports = stubPorts({
      now: () => clock.now,
      fetch: async (input, init) => {
        if (!String(input).includes("/sync")) return fetch(input, init);
        syncs++;
        if (!slow) return fetch(input, init);
        const reply = gate.then(() => fetch(input, init));
        slowDone = reply;
        return reply;
      },
    });
    const { controller: c } = await setup(env, ports);
    const signInAndAsk = async () => {
      expect(await c.handle({ type: "signIn", email, password: PASSWORD })).toEqual({ ok: true });
      const before = syncs;
      const reply = await c.handle({ type: "getState" });
      return { reply, started: syncs - before };
    };

    // during: the first store's sync hangs while the server is set again, and ends only after
    await c.handle({ type: "signIn", email, password: PASSWORD });
    slow = true;
    expect(await c.handle({ type: "getState" })).toMatchObject({ state: { syncing: true } });
    expect(await c.handle({ type: "setServer", url: env.server.url })).toEqual({ ok: true });
    slow = false;
    release();
    await slowDone.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 100)); // the old sync's finally runs
    const during = await signInAndAsk();
    expect(during.started).toBe(1);
    expect(during.reply).toMatchObject({ state: { view: "unlocked", syncing: true } });
    await vi.waitFor(async () =>
      expect(await c.handle({ type: "getState" })).toMatchObject({ state: { syncing: false } }),
    );

    // after: a sync has just finished (inside the cooldown) when the server is set again
    clock.now += 100;
    expect(await c.handle({ type: "setServer", url: env.server.url })).toEqual({ ok: true });
    const after = await signInAndAsk();
    expect(after.started).toBe(1);
  });

  test("signs in with a TOTP second factor", async () => {
    const { email } = await registerWithItem(env.server);
    const owner = plainClient(env.server);
    await owner.store.signIn(email, PASSWORD, { name: "Vitest", type: "web" });
    const { secret } = await owner.api.totpSetup();
    const params = parseTotpSecret(secret);
    await owner.api.totpConfirm((await totpNow(params, env.serverClock.now)).code);
    env.serverClock.now += 30_000;
    await owner.store.signOut();

    const { controller: c } = await setup(env);
    expect(await c.handle({ type: "signIn", email, password: PASSWORD })).toEqual({
      ok: true,
      twoFactor: { methods: ["totp", "recovery"], webauthnOnly: false },
    });
    expect(await c.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "two-factor", methods: ["totp", "recovery"], webauthnOnly: false },
    });
    expect(await c.handle({ type: "twoFactor", method: "totp", code: "000000" })).toEqual({
      ok: false,
      error: "invalid_two_factor",
    });
    // a wrong code keeps the pending sign-in
    expect(await c.handle({ type: "getState" })).toMatchObject({
      state: { view: "two-factor" },
    });
    const { code } = await totpNow(params, env.serverClock.now);
    expect(await c.handle({ type: "twoFactor", method: "totp", code })).toEqual({ ok: true });
    expect(await c.handle({ type: "getState" })).toMatchObject({
      ok: true,
      state: { view: "unlocked", email },
    });
  });

  test("an idle lock during a pending two-factor sign-in keeps it", async () => {
    const { email } = await registerWithItem(env.server);
    const owner = plainClient(env.server);
    await owner.store.signIn(email, PASSWORD, { name: "Vitest", type: "web" });
    const { secret } = await owner.api.totpSetup();
    const params = parseTotpSecret(secret);
    await owner.api.totpConfirm((await totpNow(params, env.serverClock.now)).code);
    env.serverClock.now += 30_000;
    await owner.store.signOut();

    const { controller: c } = await setup(env);
    expect(await c.handle({ type: "signIn", email, password: PASSWORD })).toMatchObject({
      ok: true,
      twoFactor: expect.anything(),
    });
    await c.lock();
    expect(await c.handle({ type: "getState" })).toMatchObject({
      state: { view: "two-factor" },
    });
    const { code } = await totpNow(params, env.serverClock.now);
    expect(await c.handle({ type: "twoFactor", method: "totp", code })).toEqual({ ok: true });
    expect(await c.handle({ type: "getState" })).toMatchObject({
      ok: true,
      state: { view: "unlocked", email },
    });
  });

  test("idle lock clears the parked keys from session storage", async () => {
    const { email } = await registerWithItem(env.server);
    const { session, storage, controller: c } = await setup(env);
    await c.handle({ type: "signIn", email, password: PASSWORD });
    await storage.flush();
    expect(session.data.keys).toBeDefined();
    await c.lock();
    await storage.flush();
    expect(session.data.keys).toBeUndefined();
  });

  test("setServer refuses a URL with credentials", async () => {
    const { controller: c } = await setup(env);
    expect(await c.handle({ type: "setServer", url: "https://user:pw@example.com" })).toEqual({
      ok: false,
      error: "invalid_server",
    });
  });

  test("a worker restart with parked keys sets the idle interval again", async () => {
    const { email } = await registerWithItem(env.server);
    const { local, session, storage, controller: a } = await setup(env);
    await a.handle({ type: "signIn", email, password: PASSWORD });
    await storage.flush();
    const ports = stubPorts();
    const b = await ExtensionController.create(await openStorage({ local, session }), ports);
    expect(await b.handle({ type: "getState" })).toMatchObject({ state: { view: "unlocked" } });
    expect(ports.onUnlockedChange).toHaveBeenCalledWith(true, expect.any(Number));
  });

  test("an account with WebAuthn only reports webauthnOnly", async () => {
    const { email } = await registerWithItem(env.server);
    // The server's soft authenticator is not reachable from this package (see the task report),
    // so the login answer is stubbed at the HTTP boundary; prelogin and KDF stay real.
    let methods = ["webauthn"];
    const ports = stubPorts({
      fetch: async (input, init) => {
        if (String(input).endsWith("/api/v1/auth/login")) {
          return Response.json({
            status: "two_factor_required",
            challengeToken: "c",
            methods,
            webauthnOptions: {},
          });
        }
        return fetch(input, init);
      },
    });
    const { controller: c } = await setup(env, ports);
    expect(await c.handle({ type: "signIn", email, password: PASSWORD })).toEqual({
      ok: true,
      twoFactor: { methods: [], webauthnOnly: true },
    });
    expect(await c.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "two-factor", methods: [], webauthnOnly: true },
    });
    expect(await c.handle({ type: "cancelSignIn" })).toEqual({ ok: true });
    expect(await c.handle({ type: "getState" })).toEqual({
      ok: true,
      state: { view: "signed-out", serverUrl: env.server.url },
    });

    methods = ["webauthn", "recovery"];
    expect(await c.handle({ type: "signIn", email, password: PASSWORD })).toEqual({
      ok: true,
      twoFactor: { methods: ["recovery"], webauthnOnly: false },
    });
  });
});

describe("ExtensionController boot cleanup", () => {
  const env = useServer();

  test("a signed-out start clears stale session keys and the sync alarm", async () => {
    const local = fakeStorageArea({ serverUrl: env.server.url });
    const session = fakeStorageArea({ keys: { stale: true } });
    const ports = stubPorts();
    const storage = await openStorage({ local, session });
    await ExtensionController.create(storage, ports);
    expect(ports.onUnlockedChange).toHaveBeenCalledWith(false, null);
    expect(session.data.keys).toBeUndefined();
  });

  test("a start without a server URL clears stale session keys and the sync alarm", async () => {
    const local = fakeStorageArea();
    const session = fakeStorageArea({ keys: { stale: true } });
    const ports = stubPorts();
    const storage = await openStorage({ local, session });
    await ExtensionController.create(storage, ports);
    expect(ports.onUnlockedChange).toHaveBeenCalledWith(false, null);
    expect(session.data.keys).toBeUndefined();
  });
});
