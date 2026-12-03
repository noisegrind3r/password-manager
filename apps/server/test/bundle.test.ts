import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, inject, test, vi } from "vitest";

const run = promisify(execFile);
const pkg = fileURLToPath(new URL("..", import.meta.url));
const KEY = Buffer.alloc(32, 7).toString("base64");

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  server.close();
  return port;
}

test("the bundle migrates from its own drizzle folder and serves health", async () => {
  await run("node", ["build.mjs"], { cwd: pkg });
  const port = await freePort();
  const env = {
    ...process.env,
    DATABASE_URL: inject("databaseUrl"),
    SERVER_SECRET: KEY,
    TOTP_ENCRYPTION_KEY: KEY,
    WEBAUTHN_RP_ID: "localhost",
    WEBAUTHN_ORIGIN: "http://localhost",
    HOST: "127.0.0.1",
    PORT: String(port),
  };
  const migrated = await run("node", ["dist/cli.js", "migrate"], { cwd: pkg, env });
  expect(migrated.stdout).toContain("Migrations applied");
  const server = spawn("node", ["dist/main.js"], { cwd: pkg, env, stdio: "ignore" });
  try {
    await vi.waitFor(
      async () => {
        const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
        expect(await response.json()).toEqual({ status: "ok" });
      },
      { timeout: 20_000, interval: 250 },
    );
  } finally {
    server.kill("SIGTERM");
    await once(server, "exit");
  }
}, 120_000);
