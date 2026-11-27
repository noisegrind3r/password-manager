import { buildApp } from "./app";
import { loadConfig } from "./config";
import { createDb } from "./db/client";
import { purgeExpired } from "./jobs";

const PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;

const config = loadConfig();
const { db, close } = createDb(config.databaseUrl);
const app = await buildApp({ db, config });

const purge = () =>
  purgeExpired(db, new Date())
    .then((result) => app.log.info(result, "purged expired data"))
    .catch((err: unknown) => app.log.error({ err }, "purge failed"));
const timer = setInterval(purge, PURGE_INTERVAL_MS);
timer.unref();

async function shutdown(signal: string): Promise<void> {
  app.log.info({ signal }, "shutting down");
  clearInterval(timer);
  await app.close(); // waits for in-flight requests
  await close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: config.port, host: config.host });
await purge();
