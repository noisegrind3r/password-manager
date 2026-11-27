import { createServer } from "node:http";
import { startTestDatabase, startTestServer } from "@pm/server/testing";

export const API_PORT = 18787;
export const CONTROL_PORT = 18788;

const database = await startTestDatabase();
const server = await startTestServer({
  databaseUrl: database.url,
  port: API_PORT,
  webauthnOrigin: "http://localhost:4173",
  authRateLimitMax: 10_000,
});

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
  res.writeHead(404).end();
});
control.listen(CONTROL_PORT, "127.0.0.1");

async function shutdown() {
  control.close();
  await server.close();
  await database.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
