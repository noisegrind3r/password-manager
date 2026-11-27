import { and, inArray, isNotNull, lt } from "drizzle-orm";
import type { Db } from "./db/client";
import { authChallenges, folders, items, sessions, users } from "./db/schema";
import { bumpRevision } from "./vault/repo";

export const TRASH_RETENTION_MS = 30 * 86_400_000;

/** Hard-deletes old trash (forcing affected clients to full-sync) and expired auth state. */
export async function purgeExpired(db: Db, now: Date): Promise<{ items: number; folders: number }> {
  const cutoff = new Date(now.getTime() - TRASH_RETENTION_MS);
  return db.transaction(async (tx) => {
    // Lock owners first, in id order, like VaultRepo does, so a purge cannot deadlock with a write.
    const expiredItemOwners = await tx
      .selectDistinct({ userId: items.userId })
      .from(items)
      .where(and(isNotNull(items.deletedAt), lt(items.deletedAt, cutoff)));
    const expiredFolderOwners = await tx
      .selectDistinct({ userId: folders.userId })
      .from(folders)
      .where(and(isNotNull(folders.deletedAt), lt(folders.deletedAt, cutoff)));
    const ownerIds = [
      ...new Set([...expiredItemOwners, ...expiredFolderOwners].map((o) => o.userId)),
    ].sort();
    if (ownerIds.length > 0) {
      await tx
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.id, ownerIds))
        .orderBy(users.id)
        .for("update");
    }
    const deletedItems = await tx
      .delete(items)
      .where(and(isNotNull(items.deletedAt), lt(items.deletedAt, cutoff)))
      .returning({ userId: items.userId });
    const deletedFolders = await tx
      .delete(folders)
      .where(and(isNotNull(folders.deletedAt), lt(folders.deletedAt, cutoff)))
      .returning({ userId: folders.userId });
    const affected = new Set([...deletedItems, ...deletedFolders].map((r) => r.userId));
    for (const userId of affected) await bumpRevision(tx, userId, { purge: true });
    await tx.delete(sessions).where(lt(sessions.expiresAt, now));
    await tx.delete(authChallenges).where(lt(authChallenges.expiresAt, now));
    return { items: deletedItems.length, folders: deletedFolders.length };
  });
}
