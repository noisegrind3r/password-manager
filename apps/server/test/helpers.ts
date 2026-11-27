import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, beforeEach, inject } from "vitest";
import { buildApp } from "../src/app";
import type { Config } from "../src/config";
import { createDb, type Db } from "../src/db/client";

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
