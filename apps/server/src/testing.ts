import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import type { Role } from "@pm/api";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { eq, sql } from "drizzle-orm";
import { buildApp } from "./app";
import { createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { instanceSettings } from "./db/schema";
import { createInvite } from "./invites";

const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));

/** Test-only helpers for other packages (client tests, Playwright). Never imported by main.ts. */

export async function startTestDatabase(): Promise<{ url: string; stop: () => Promise<void> }> {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = container.getConnectionUri();
  const { db, close } = createDb(url);
  await runMigrations(db, MIGRATIONS);
  await close();
  return {
    url,
    stop: async () => {
      await container.stop();
    },
  };
}

export type TestServer = {
  /** e.g. http://127.0.0.1:54321 */
  url: string;
  /** url + "/api/v1" */
  baseUrl: string;
  createInvite: (role?: Role) => Promise<string>;
  /** Puts the instance settings back to their defaults (invite-only registration, 2FA optional). */
  resetInstanceSettings: () => Promise<void>;
  close: () => Promise<void>;
};

/** Starts the real API on a random port over an emptied database. */
export async function startTestServer(options: {
  databaseUrl: string;
  now?: () => Date;
  webauthnOrigin?: string;
  port?: number;
  authRateLimitMax?: number;
}): Promise<TestServer> {
  const { db, close } = createDb(options.databaseUrl);
  await db.execute(
    sql`TRUNCATE users, invites, instance_settings, security_events RESTART IDENTITY CASCADE`,
  );
  const now = options.now ?? (() => new Date());
  const app = await buildApp({
    db,
    now,
    logger: false,
    authRateLimit:
      options.authRateLimitMax === undefined
        ? undefined
        : { max: options.authRateLimitMax, timeWindow: "1 minute" },
    config: {
      databaseUrl: options.databaseUrl,
      serverSecret: new Uint8Array(32).fill(1),
      totpKey: new Uint8Array(32).fill(2),
      webauthn: {
        rpId: "localhost",
        rpName: "PM Test",
        origin: options.webauthnOrigin ?? "http://localhost:5173",
      },
      port: 0,
      host: "127.0.0.1",
      trustProxy: false,
    },
  });
  await app.listen({ port: options.port ?? 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    baseUrl: `${url}/api/v1`,
    createInvite: async (role = "user") =>
      (await createInvite(db, { role, email: null, createdBy: null, expiresInHours: 24 }, now()))
        .token,
    resetInstanceSettings: async () => {
      await db
        .update(instanceSettings)
        .set({ registrationMode: "invite", require2fa: false })
        .where(eq(instanceSettings.id, 1));
    },
    close: async () => {
      await app.close();
      await close();
    },
  };
}
