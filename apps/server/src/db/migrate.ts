import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Db } from "./client";
import type * as schema from "./schema";

/**
 * Applies the migrations in `migrationsFolder`. Callers resolve it from their own file, so the
 * same rule works under tsx (src/) and in the bundle (dist/): both sit next to drizzle/.
 */
export async function runMigrations(db: Db, migrationsFolder: string): Promise<void> {
  await migrate(db as PostgresJsDatabase<typeof schema>, { migrationsFolder });
}
