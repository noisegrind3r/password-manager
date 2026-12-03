import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config";
import { createDb, type Db } from "./db/client";
import { runMigrations } from "./db/migrate";
import { createInvite } from "./invites";

const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));

async function withDb(fn: (db: Db) => Promise<void>): Promise<void> {
  const { db, close } = createDb(loadConfig().databaseUrl);
  try {
    await fn(db);
  } finally {
    await close();
  }
}

function init(): void {
  if (existsSync(".env")) {
    console.error(".env already exists; refusing to overwrite it");
    process.exitCode = 1;
    return;
  }
  const secret = () => randomBytes(32).toString("base64");
  const env = readFileSync(".env.example", "utf8")
    .replace(/^SERVER_SECRET=.*$/m, `SERVER_SECRET=${secret()}`)
    .replace(/^TOTP_ENCRYPTION_KEY=.*$/m, `TOTP_ENCRYPTION_KEY=${secret()}`);
  writeFileSync(".env", env, { mode: 0o600 });
  console.log("Created .env with fresh secrets. Keep a copy of it together with your backups.");
}

const command = process.argv[2];
switch (command) {
  case "init":
    init();
    break;
  case "migrate":
    await withDb(async (db) => {
      await runMigrations(db, MIGRATIONS);
      console.log("Migrations applied");
    });
    break;
  case "create-admin":
    await withDb(async (db) => {
      const { invite, token } = await createInvite(
        db,
        { role: "admin", email: null, createdBy: null, expiresInHours: 24 },
        new Date(),
      );
      console.log(`Administrator invite, valid until ${invite.expiresAt.toISOString()}:`);
      console.log(token);
    });
    break;
  default:
    console.error("Usage: cli <init|migrate|create-admin>");
    process.exitCode = 1;
}
