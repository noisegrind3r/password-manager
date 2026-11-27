import { randomBytes, randomUUID } from "node:crypto";
import type { LoginResponse, Role, TwoFactorChallenge } from "@pm/api";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, inject } from "vitest";
import { buildApp } from "../src/app";
import type { Config } from "../src/config";
import { createDb, type Db } from "../src/db/client";
import { createInvite } from "../src/invites";
import { totpCode, totpStep } from "../src/security/totp";
import { SoftAuthenticator } from "./soft-authenticator";

export class TestClock {
  current = new Date("2026-06-01T12:00:00.000Z");
  now = (): Date => new Date(this.current);
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export const MINUTE = 60_000;
export const DAY = 86_400_000;

export function testConfig(databaseUrl: string): Config {
  return {
    databaseUrl,
    serverSecret: new Uint8Array(32).fill(1),
    totpKey: new Uint8Array(32).fill(2),
    webauthn: { rpId: "localhost", rpName: "PM Test", origin: "http://localhost:5173" },
    port: 0,
    host: "127.0.0.1",
    trustProxy: false,
  };
}

export type TestEnv = { app: FastifyInstance; db: Db; clock: TestClock };

/** A fresh app, clock and empty database for every test. Read fields lazily inside tests. */
export function useTestApp(): TestEnv {
  const env = {} as TestEnv;
  let close: () => Promise<void> = async () => {};
  beforeAll(() => {
    const created = createDb(inject("databaseUrl"));
    env.db = created.db;
    close = created.close;
  });
  beforeEach(async () => {
    await env.db.execute(
      sql`TRUNCATE users, invites, instance_settings, security_events RESTART IDENTITY CASCADE`,
    );
    env.clock = new TestClock();
    env.app = await buildApp({
      db: env.db,
      config: testConfig(inject("databaseUrl")),
      now: env.clock.now,
      logger: false,
    });
  });
  afterEach(async () => {
    await env.app.close();
  });
  afterAll(async () => {
    await close();
  });
  return env;
}

export const randomBase64 = (bytes: number): string => randomBytes(bytes).toString("base64");

export function registrationBody(email: string, inviteToken: string, authKey = randomBase64(32)) {
  return {
    email,
    kdfSalt: randomBase64(16),
    kdfParams: { m: 65536, t: 3, p: 1 },
    authKey,
    protectedUserKey: randomBase64(73),
    publicKey: randomBase64(32),
    encryptedPrivateKey: randomBase64(73),
    inviteToken,
  };
}

export async function inviteToken(
  env: TestEnv,
  opts: { role?: Role; email?: string | null; expiresInHours?: number } = {},
): Promise<string> {
  const { token } = await createInvite(
    env.db,
    {
      role: opts.role ?? "user",
      email: opts.email ?? null,
      createdBy: null,
      expiresInHours: opts.expiresInHours ?? 24,
    },
    env.clock.now(),
  );
  return token;
}

export type RegisteredUser = {
  userId: string;
  email: string;
  authKey: string;
  registration: ReturnType<typeof registrationBody>;
};

export async function registerUser(
  env: TestEnv,
  email = `user-${randomUUID()}@example.com`,
  opts: { role?: Role } = {},
): Promise<RegisteredUser> {
  const registration = registrationBody(email, await inviteToken(env, { role: opts.role }));
  const res = await env.app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: registration,
  });
  if (res.statusCode !== 201) throw new Error(`register failed: ${res.body}`);
  return { userId: res.json().userId, email, authKey: registration.authKey, registration };
}

export type TestUser = RegisteredUser & {
  token: string;
  headers: { authorization: string };
};

export async function login(env: TestEnv, email: string, authKey: string): Promise<LoginResponse> {
  const res = await env.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, authKey, deviceName: "Test device", deviceType: "web" },
  });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  return res.json();
}

export async function registerAndLogin(
  env: TestEnv,
  opts: { email?: string; role?: Role } = {},
): Promise<TestUser> {
  const user = await registerUser(env, opts.email, { role: opts.role });
  const result = await login(env, user.email, user.authKey);
  if (result.status !== "ok") throw new Error("expected a login without second factor");
  return {
    ...user,
    token: result.sessionToken,
    headers: { authorization: `Bearer ${result.sessionToken}` },
  };
}

export function currentTotp(env: TestEnv, secret: string): string {
  return totpCode(secret, totpStep(env.clock.now().getTime()));
}

/** A six-digit code that is valid for none of the accepted steps. */
export function wrongTotp(env: TestEnv, secret: string): string {
  const step = totpStep(env.clock.now().getTime());
  const valid = new Set([step - 1, step, step + 1].map((s) => totpCode(secret, s)));
  for (let n = 0; ; n++) {
    const candidate = n.toString().padStart(6, "0");
    if (!valid.has(candidate)) return candidate;
  }
}

/** Enables TOTP, then moves the clock 30 s so the next code is not a replay. */
export async function enableTotp(
  env: TestEnv,
  user: TestUser,
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const setup = await env.app.inject({
    method: "POST",
    url: "/api/v1/2fa/totp/setup",
    headers: user.headers,
  });
  if (setup.statusCode !== 200) throw new Error(`totp setup failed: ${setup.body}`);
  const { secret } = setup.json();
  const confirm = await env.app.inject({
    method: "POST",
    url: "/api/v1/2fa/totp/confirm",
    headers: user.headers,
    payload: { code: currentTotp(env, secret) },
  });
  if (confirm.statusCode !== 200) throw new Error(`totp confirm failed: ${confirm.body}`);
  env.clock.advance(30_000);
  return { secret, recoveryCodes: confirm.json().recoveryCodes };
}

export async function startTwoFactorLogin(
  env: TestEnv,
  user: RegisteredUser,
): Promise<TwoFactorChallenge> {
  const result = await login(env, user.email, user.authKey);
  if (result.status !== "two_factor_required") throw new Error("expected a 2FA challenge");
  return result;
}

export async function registerAuthenticator(
  env: TestEnv,
  user: TestUser,
  name = "YubiKey",
  authenticator = new SoftAuthenticator(),
): Promise<{ authenticator: SoftAuthenticator; recoveryCodes: string[] | null }> {
  const options = await env.app.inject({
    method: "POST",
    url: "/api/v1/2fa/webauthn/options",
    headers: user.headers,
  });
  if (options.statusCode !== 200) throw new Error(`webauthn options failed: ${options.body}`);
  const verify = await env.app.inject({
    method: "POST",
    url: "/api/v1/2fa/webauthn/verify",
    headers: user.headers,
    payload: { name, attestation: authenticator.register(options.json()) },
  });
  if (verify.statusCode !== 200) throw new Error(`webauthn verify failed: ${verify.body}`);
  return { authenticator, recoveryCodes: verify.json().recoveryCodes };
}
