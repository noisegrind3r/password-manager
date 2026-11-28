import type { FolderRecord, ItemRecord, ItemType, SyncResponse } from "@pm/api";
import { and, eq, gt, inArray, isNotNull, isNull, type SQL, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { type FolderRow, folders, type ItemRow, items, securityEvents, users } from "../db/schema";
import type { RequestMeta } from "../events";
import { type AppError, errors } from "../http/errors";

export type ItemInput = {
  type: ItemType;
  folderId: string | null;
  encryptedItemKey: string;
  encryptedData: string;
};
export type NewItem = ItemInput & { id: string };

const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

export function toItemRecord(row: ItemRow): ItemRecord {
  return {
    id: row.id,
    type: row.type,
    folderId: row.folderId,
    encryptedItemKey: row.encryptedItemKey,
    encryptedData: row.encryptedData,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: iso(row.deletedAt),
  };
}

export function toFolderRecord(row: FolderRow): FolderRecord {
  return {
    id: row.id,
    encryptedName: row.encryptedName,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: iso(row.deletedAt),
  };
}

/**
 * Increments the user's vault revision and returns the new value. The row lock it takes
 * serializes vault writes per user, so revisions are assigned in commit order.
 * With `purge`, records the revision of a hard delete so lagging clients do a full sync.
 */
export async function bumpRevision(
  db: Db,
  userId: string,
  opts: { purge?: boolean } = {},
): Promise<number> {
  const next = sql`${users.vaultRevision} + 1`;
  const [row] = await db
    .update(users)
    .set(opts.purge ? { vaultRevision: next, purgeRevision: next } : { vaultRevision: next })
    .where(eq(users.id, userId))
    .returning({ revision: users.vaultRevision });
  if (!row) throw errors.unauthorized();
  return row.revision;
}

/** All vault data access goes through this class, which always filters by the owner. */
export class VaultRepo {
  constructor(
    private readonly db: Db,
    private readonly userId: string,
    private readonly now: () => Date,
  ) {}

  sync(since: number | undefined): Promise<SyncResponse> {
    return this.db.transaction(
      async (tx) => {
        const user = await tx.query.users.findFirst({ where: eq(users.id, this.userId) });
        if (!user) throw errors.unauthorized();
        // A client behind the last hard delete, or ahead of us (server restored from a
        // backup), cannot apply a delta safely.
        const delta =
          since !== undefined && since >= user.purgeRevision && since <= user.vaultRevision
            ? since
            : null;
        const itemFilter: SQL | undefined =
          delta === null
            ? eq(items.userId, this.userId)
            : and(eq(items.userId, this.userId), gt(items.revision, delta));
        const folderFilter: SQL | undefined =
          delta === null
            ? eq(folders.userId, this.userId)
            : and(eq(folders.userId, this.userId), gt(folders.revision, delta));
        const itemRows = await tx.select().from(items).where(itemFilter).orderBy(items.revision);
        const folderRows = await tx
          .select()
          .from(folders)
          .where(folderFilter)
          .orderBy(folders.revision);
        return {
          revision: user.vaultRevision,
          full: delta === null,
          items: itemRows.map(toItemRecord),
          folders: folderRows.map(toFolderRecord),
          account: {
            kdfSalt: user.kdfSalt,
            kdfParams: user.kdfParams,
            protectedUserKey: user.protectedUserKey,
            encryptedPrivateKey: user.encryptedPrivateKey,
            publicKey: user.publicKey,
            settings: user.settings,
          },
        };
      },
      { isolationLevel: "repeatable read" },
    );
  }

  createItems(inputs: NewItem[], importMeta?: RequestMeta): Promise<ItemRecord[]> {
    if (new Set(inputs.map((i) => i.id)).size !== inputs.length) {
      throw errors.validation("Duplicate item ids in request");
    }
    const now = this.now();
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      await this.assertFoldersUsable(
        tx,
        inputs.map((i) => i.folderId),
      );
      const revision = await bumpRevision(tx, this.userId);
      const rows = await tx
        .insert(items)
        .values(
          inputs.map((i) => ({
            ...i,
            userId: this.userId,
            revision,
            createdAt: now,
            updatedAt: now,
          })),
        )
        .onConflictDoNothing({ target: items.id })
        .returning();
      if (rows.length !== inputs.length)
        throw errors.conflict("An item with this id already exists");
      if (importMeta) {
        await tx.insert(securityEvents).values({
          userId: this.userId,
          type: "import",
          ip: importMeta.ip,
          userAgent: importMeta.userAgent,
          createdAt: now,
        });
      }
      return rows.map(toItemRecord);
    });
  }

  updateItem(id: string, expectedRevision: number, input: ItemInput): Promise<ItemRecord> {
    const now = this.now();
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      await this.assertFoldersUsable(tx, [input.folderId]);
      const revision = await bumpRevision(tx, this.userId);
      const [row] = await tx
        .update(items)
        .set({ ...input, revision, updatedAt: now })
        .where(
          and(
            eq(items.id, id),
            eq(items.userId, this.userId),
            eq(items.revision, expectedRevision),
            isNull(items.deletedAt),
          ),
        )
        .returning();
      if (row) return toItemRecord(row);
      throw await this.conflictOrMissing(tx, id);
    });
  }

  trashItem(id: string): Promise<ItemRecord> {
    const now = this.now();
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      const current = await this.findItem(tx, id);
      if (!current) throw errors.notFound();
      if (current.deletedAt) return toItemRecord(current);
      const revision = await bumpRevision(tx, this.userId);
      const [row] = await tx
        .update(items)
        .set({ deletedAt: now, revision, updatedAt: now })
        .where(and(eq(items.id, id), eq(items.userId, this.userId)))
        .returning();
      if (!row) throw errors.notFound();
      return toItemRecord(row);
    });
  }

  restoreItem(id: string): Promise<ItemRecord> {
    const now = this.now();
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      const current = await this.findItem(tx, id);
      if (!current) throw errors.notFound();
      if (!current.deletedAt) return toItemRecord(current);
      const folderAlive =
        current.folderId !== null &&
        (await tx.query.folders.findFirst({
          where: and(
            eq(folders.id, current.folderId),
            eq(folders.userId, this.userId),
            isNull(folders.deletedAt),
          ),
        })) !== undefined;
      const revision = await bumpRevision(tx, this.userId);
      const [row] = await tx
        .update(items)
        .set({
          deletedAt: null,
          folderId: folderAlive ? current.folderId : null,
          revision,
          updatedAt: now,
        })
        .where(and(eq(items.id, id), eq(items.userId, this.userId)))
        .returning();
      if (!row) throw errors.notFound();
      return toItemRecord(row);
    });
  }

  /** Only items already in the trash can be deleted permanently. */
  purgeItem(id: string): Promise<void> {
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      const current = await this.findItem(tx, id);
      if (!current) throw errors.notFound();
      if (!current.deletedAt) {
        throw errors.conflict("Move the item to the trash before deleting it permanently");
      }
      const deleted = await tx
        .delete(items)
        .where(and(eq(items.id, id), eq(items.userId, this.userId), isNotNull(items.deletedAt)))
        .returning({ id: items.id });
      if (deleted.length === 0) throw errors.notFound();
      await bumpRevision(tx, this.userId, { purge: true });
    });
  }

  createFolder(input: { id: string; encryptedName: string }): Promise<FolderRecord> {
    const now = this.now();
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      const revision = await bumpRevision(tx, this.userId);
      const [row] = await tx
        .insert(folders)
        .values({ ...input, userId: this.userId, revision, createdAt: now, updatedAt: now })
        .onConflictDoNothing({ target: folders.id })
        .returning();
      if (!row) throw errors.conflict("A folder with this id already exists");
      return toFolderRecord(row);
    });
  }

  updateFolder(
    id: string,
    expectedRevision: number,
    input: { encryptedName: string },
  ): Promise<FolderRecord> {
    const now = this.now();
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      const revision = await bumpRevision(tx, this.userId);
      const [row] = await tx
        .update(folders)
        .set({ encryptedName: input.encryptedName, revision, updatedAt: now })
        .where(
          and(
            eq(folders.id, id),
            eq(folders.userId, this.userId),
            eq(folders.revision, expectedRevision),
            isNull(folders.deletedAt),
          ),
        )
        .returning();
      if (row) return toFolderRecord(row);
      const current = await tx.query.folders.findFirst({
        where: and(eq(folders.id, id), eq(folders.userId, this.userId)),
      });
      throw current
        ? errors.conflict("Folder was changed by another client", {
            current: toFolderRecord(current),
          })
        : errors.notFound();
    });
  }

  /** Soft-deletes the folder and moves its items to "no folder". */
  deleteFolder(id: string): Promise<void> {
    const now = this.now();
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx);
      const current = await tx.query.folders.findFirst({
        where: and(eq(folders.id, id), eq(folders.userId, this.userId)),
      });
      if (!current) throw errors.notFound();
      if (current.deletedAt) return;
      const revision = await bumpRevision(tx, this.userId);
      await tx
        .update(folders)
        .set({ deletedAt: now, revision, updatedAt: now })
        .where(and(eq(folders.id, id), eq(folders.userId, this.userId)));
      await tx
        .update(items)
        .set({ folderId: null, revision, updatedAt: now })
        .where(and(eq(items.folderId, id), eq(items.userId, this.userId)));
    });
  }

  private async lockUser(tx: Db): Promise<void> {
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, this.userId))
      .for("update");
    if (!row) throw errors.unauthorized();
  }

  private findItem(tx: Db, id: string): Promise<ItemRow | undefined> {
    return tx.query.items.findFirst({
      where: and(eq(items.id, id), eq(items.userId, this.userId)),
    });
  }

  private async conflictOrMissing(tx: Db, id: string): Promise<AppError> {
    const current = await this.findItem(tx, id);
    return current
      ? errors.conflict("Item was changed by another client", { current: toItemRecord(current) })
      : errors.notFound();
  }

  private async assertFoldersUsable(tx: Db, folderIds: (string | null)[]): Promise<void> {
    const wanted = [...new Set(folderIds.filter((id): id is string => id !== null))];
    if (wanted.length === 0) return;
    const found = await tx
      .select({ id: folders.id })
      .from(folders)
      .where(
        and(
          eq(folders.userId, this.userId),
          isNull(folders.deletedAt),
          inArray(folders.id, wanted),
        ),
      );
    if (found.length !== wanted.length) throw errors.validation("Folder does not exist");
  }
}
