import { randomUUID } from "node:crypto";
import { startTestServer, type TestServer } from "@pm/server/testing";
import { parseTotpSecret, totpNow } from "@pm/vault";
import { afterEach, beforeEach, inject } from "vitest";
import type { ApiClient, Device } from "../src/index";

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
