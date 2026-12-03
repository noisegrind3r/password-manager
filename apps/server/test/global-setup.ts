import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { createDb } from "../src/db/client";
import { runMigrations } from "../src/db/migrate";

const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));

export default async function setup(project: TestProject) {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = container.getConnectionUri();
  const { db, close } = createDb(url);
  await runMigrations(db, MIGRATIONS);
  await close();
  project.provide("databaseUrl", url);
  return async () => {
    await container.stop();
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
