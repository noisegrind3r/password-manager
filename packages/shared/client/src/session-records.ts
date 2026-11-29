import type { FolderRecord, ItemRecord } from "@pm/api";

/** The ciphertext twin of a session's decrypted maps; what the encrypted cache is written from. */
export type RecordMirror = {
  items: Map<string, ItemRecord>;
  folders: Map<string, FolderRecord>;
};

export function mirrorOf(items: ItemRecord[], folders: FolderRecord[]): RecordMirror {
  return {
    items: new Map(items.map((r) => [r.id, r])),
    folders: new Map(folders.map((r) => [r.id, r])),
  };
}

function mergeById<T extends { id: string; revision: number }>(
  current: Map<string, T>,
  incoming: T[],
  full: boolean,
  snapshotRevision: number,
): Map<string, T> {
  const next = full ? new Map<string, T>() : current;
  for (const r of incoming) {
    const have = current.get(r.id);
    next.set(r.id, have && have.revision >= r.revision ? have : r);
  }
  if (full) {
    // local writes newer than the snapshot must survive it, as in the decrypted maps
    for (const [id, have] of current) {
      if (have.revision > snapshotRevision && !next.has(id)) next.set(id, have);
    }
  }
  return next;
}

/** Applies a sync response: a full one replaces the mirror, a delta merges by id. */
export function mergeSync(
  mirror: RecordMirror,
  response: { full: boolean; revision: number; items: ItemRecord[]; folders: FolderRecord[] },
): RecordMirror {
  return {
    items: mergeById(mirror.items, response.items, response.full, response.revision),
    folders: mergeById(mirror.folders, response.folders, response.full, response.revision),
  };
}
