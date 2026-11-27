import type { FolderRecord, ItemRecord, ItemType } from "@pm/api";
import type { AccountKeys } from "@pm/crypto";
import { type ItemPayload, openFolderName, openItem } from "@pm/vault";

type Meta = {
  id: string;
  type: ItemType;
  folderId: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type VaultItem =
  | (Meta & { status: "ok"; payload: ItemPayload })
  | (Meta & { status: "corrupt" });

export type VaultFolder = {
  id: string;
  /** null when the name cannot be decrypted */
  name: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

function meta(record: ItemRecord): Meta {
  return {
    id: record.id,
    type: record.type,
    folderId: record.folderId,
    revision: record.revision,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
}

export function decryptItem(keys: AccountKeys, userId: string, record: ItemRecord): VaultItem {
  try {
    return { ...meta(record), status: "ok", payload: openItem(keys.userKey, userId, record) };
  } catch {
    return { ...meta(record), status: "corrupt" };
  }
}

export function decryptFolder(
  keys: AccountKeys,
  userId: string,
  record: FolderRecord,
): VaultFolder {
  let name: string | null;
  try {
    name = openFolderName(keys.userKey, userId, record.id, record.encryptedName);
  } catch {
    name = null;
  }
  return {
    id: record.id,
    name,
    revision: record.revision,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
}

const HISTORY_LIMIT = 10;

/** When a login's password changes, the old one goes to the front of passwordHistory. */
export function withPasswordHistory(
  previous: VaultItem | undefined,
  next: ItemPayload,
  nowIso: string,
): ItemPayload {
  if (previous?.status !== "ok" || previous.payload.type !== "login" || next.type !== "login") {
    return next;
  }
  const oldPassword = previous.payload.login.password;
  if (!oldPassword || oldPassword === next.login.password) return next;
  return {
    ...next,
    passwordHistory: [{ password: oldPassword, changedAt: nowIso }, ...next.passwordHistory].slice(
      0,
      HISTORY_LIMIT,
    ),
  };
}
