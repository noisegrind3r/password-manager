import { randomUUID } from "node:crypto";
import { startTestServer, type TestServer } from "@pm/server/testing";
import { parseTotpSecret, totpNow } from "@pm/vault";
import { afterEach, beforeEach, inject } from "vitest";
import {
  type ApiClient,
  AuthService,
  type Clock,
  createApiClient,
  type Device,
  memoryTokenStore,
  type TokenStore,
  type VaultCache,
  VaultStore,
} from "../src/index";

export type ServerEnv = {
  server: TestServer;
  /** The server's clock in ms; tests move it to step TOTP periods and re-auth windows. */
  serverClock: { now: number };
};

/** A fresh server (and emptied database) for every test. Read fields lazily inside tests. */
export function useServer(): ServerEnv {
  const env = {} as ServerEnv;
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

export const DEVICE: Device = { name: "Vitest", type: "web" };
export const PASSWORD = "correct horse battery staple 1";
export const uniqueEmail = () => `user-${randomUUID()}@example.com`;

/** Enables TOTP for the signed-in user and moves the server clock past the confirmed step. */
export async function enableTotp(
  api: ApiClient,
  serverClock: { now: number },
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const { secret } = await api.totpSetup();
  const params = parseTotpSecret(secret);
  const { code } = await totpNow(params, serverClock.now);
  const { recoveryCodes } = await api.totpConfirm(code);
  serverClock.now += 30_000;
  return { secret, recoveryCodes: recoveryCodes ?? [] };
}

export async function currentCode(secret: string, serverClock: { now: number }): Promise<string> {
  return (await totpNow(parseTotpSecret(secret), serverClock.now)).code;
}

type Timer = { at: number; fn: () => void; every: number | null };

/** Deterministic clock: timers fire only inside advance(). */
export class ManualClock implements Clock {
  private current = Date.parse("2026-06-01T12:00:00.000Z");
  private nextId = 1;
  private readonly timers = new Map<number, Timer>();

  now = (): number => this.current;
  setTimeout = (fn: () => void, ms: number): unknown => this.add(fn, ms, null);
  clearTimeout = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };
  setInterval = (fn: () => void, ms: number): unknown => this.add(fn, ms, ms);
  clearInterval = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  /** Moves time forward without firing timers (a suspended machine). */
  jump(ms: number): void {
    this.current += ms;
  }

  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      let nextKey: number | null = null;
      let next: Timer | null = null;
      for (const [key, timer] of this.timers) {
        if (timer.at <= target && (next === null || timer.at < next.at)) {
          nextKey = key;
          next = timer;
        }
      }
      if (next === null || nextKey === null) break;
      // a timer overdue after jump() fires late; time never runs backwards
      this.current = Math.max(this.current, next.at);
      if (next.every === null) this.timers.delete(nextKey);
      else next.at += next.every;
      next.fn();
    }
    this.current = target;
  }

  private add(fn: () => void, ms: number, every: number | null): number {
    const key = this.nextId++;
    this.timers.set(key, { at: this.current + ms, fn, every });
    return key;
  }
}

export type TestClient = {
  tokens: TokenStore;
  api: ReturnType<typeof createApiClient>;
  auth: AuthService;
  store: VaultStore;
  clock: ManualClock;
};

export function makeClient(
  env: ServerEnv,
  opts: {
    tokens?: TokenStore;
    fetch?: typeof fetch;
    cache?: VaultCache;
    autoLock?: boolean;
    syncIntervalMs?: number;
  } = {},
): TestClient {
  const tokens = opts.tokens ?? memoryTokenStore();
  const api = createApiClient({
    baseUrl: env.server.baseUrl,
    tokenStore: tokens,
    fetch: opts.fetch,
  });
  const auth = new AuthService(api, tokens);
  const clock = new ManualClock();
  return {
    tokens,
    api,
    auth,
    clock,
    store: new VaultStore({
      api,
      auth,
      tokens,
      clock,
      cache: opts.cache,
      autoLock: opts.autoLock,
      syncIntervalMs: opts.syncIntervalMs,
    }),
  };
}

/** Registers a fresh user and signs a new client in (unlocked). */
export async function signedInClient(
  env: ServerEnv,
  opts: {
    email?: string;
    password?: string;
    register?: boolean;
    tokens?: TokenStore;
    fetch?: typeof fetch;
    cache?: VaultCache;
    autoLock?: boolean;
    syncIntervalMs?: number;
  } = {},
): Promise<TestClient & { email: string; password: string }> {
  const email = opts.email ?? uniqueEmail();
  const password = opts.password ?? PASSWORD;
  const client = makeClient(env, opts);
  if (opts.register !== false) {
    await client.auth.register(email, password, await env.server.createInvite());
  }
  const result = await client.store.signIn(email, password, DEVICE);
  if (result.status !== "ok") throw new Error("expected sign-in without 2FA");
  return { ...client, email, password };
}

export function loginPayload(name: string, password = "s3cret!"): import("@pm/vault").ItemPayload {
  return {
    schemaVersion: 1,
    type: "login",
    name,
    favorite: false,
    login: { username: "alice", password, uris: [{ uri: "https://example.com", match: "domain" }] },
    passwordHistory: [],
  };
}
