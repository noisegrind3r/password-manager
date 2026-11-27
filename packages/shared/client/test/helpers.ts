import { startTestServer, type TestServer } from "@pm/server/testing";
import { afterEach, beforeEach, inject } from "vitest";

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
