import { createServer } from "node:http";
import { startTestDatabase, startTestServer } from "@pm/server/testing";
import { API_PORT, CONTROL_PORT, WEB_PORT } from "./ports";

const database = await startTestDatabase();
let server: Awaited<ReturnType<typeof startTestServer>>;
try {
  server = await startTestServer({
    databaseUrl: database.url,
    port: API_PORT,
    webauthnOrigin: `http://localhost:${WEB_PORT}`,
    authRateLimitMax: 10_000,
  });
} catch (error) {
  console.error(
    `backend start failed: ${error instanceof Error ? error.message : "unknown error"}`,
  );
  await database.stop().catch(() => undefined);
  process.exit(1);
}

/** Test-only control channel on localhost: invites for new test users. */
const control = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${CONTROL_PORT}`);
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.method === "POST" && url.pathname === "/invite") {
    const role = url.searchParams.get("role") === "admin" ? "admin" : "user";
    server
      .createInvite(role)
      .then((token) => {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token }));
      })
      .catch(() => res.writeHead(500).end());
    return;
  }
  if (req.method === "POST" && url.pathname === "/reset-instance-settings") {
    server
      .resetInstanceSettings()
      .then(() => res.writeHead(204).end())
      .catch(() => res.writeHead(500).end());
    return;
  }
  res.writeHead(404).end();
});
control.listen(CONTROL_PORT, "127.0.0.1");

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  setTimeout(() => process.exit(1), 10_000).unref();
  try {
    control.close();
  } catch {}
  try {
    await server.close();
  } catch {}
  try {
    await database.stop();
  } catch {}
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
