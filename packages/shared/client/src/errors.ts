import type { ErrorCode, FolderRecord, ItemRecord } from "@pm/api";
import type { ItemPayload } from "@pm/vault";
import { conflictTokens } from "./conflict-token";
import type { VaultFolder, VaultItem } from "./vault-records";

/** A problem+json answer from the server. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly extra: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The request never produced an HTTP response (offline, DNS, connection refused). */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super("network request failed", { cause });
    this.name = "NetworkError";
  }
}

export function isApiError(error: unknown, code?: ErrorCode): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}

export class WrongPasswordError extends Error {
  constructor() {
    super("the master password is not correct");
    this.name = "WrongPasswordError";
  }
}

export class VaultLockedError extends Error {
  constructor() {
    super("the vault is locked");
    this.name = "VaultLockedError";
  }
}

/** unlock() was called while another unlock of the same vault is still running. */
export class UnlockInProgressError extends Error {
  constructor() {
    super("unlock already in progress");
    this.name = "UnlockInProgressError";
  }
}

/** unlock() was called while the vault is not locked (signed out or already unlocked). */
export class NotLockedError extends Error {
  constructor() {
    super("the vault is not locked");
    this.name = "NotLockedError";
  }
}

export type ItemConflict = {
  kind: "item";
  id: string;
  mine: { payload: ItemPayload; folderId: string | null };
  theirs: VaultItem;
  theirsRecord: ItemRecord;
};

export type FolderConflict = {
  kind: "folder";
  id: string;
  mine: { name: string };
  theirs: VaultFolder;
  theirsRecord: FolderRecord;
};

/**
 * The object was changed on another device; resolve with VaultStore.resolveConflict().
 * `conflict.mine` and `conflict.theirs` hold plaintext payloads: never log or serialize this error as-is.
 */
export class ConflictError extends Error {
  constructor(
    readonly conflict: ItemConflict | FolderConflict,
    sessionToken: object,
  ) {
    super(`${conflict.kind} ${conflict.id} was changed on another device`);
    this.name = "ConflictError";
    conflictTokens.set(this, sessionToken);
  }
}
