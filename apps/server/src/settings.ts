import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { instanceSettings } from "./db/schema";

export type InstanceSettingsRow = typeof instanceSettings.$inferSelect;

/** The single settings row, created with defaults on first access. */
export async function getInstanceSettings(db: Db): Promise<InstanceSettingsRow> {
  const existing = await db.query.instanceSettings.findFirst({ where: eq(instanceSettings.id, 1) });
  if (existing) return existing;
  await db.insert(instanceSettings).values({ id: 1 }).onConflictDoNothing();
  const created = await db.query.instanceSettings.findFirst({ where: eq(instanceSettings.id, 1) });
  if (!created) throw new Error("instance_settings row is missing");
  return created;
}
