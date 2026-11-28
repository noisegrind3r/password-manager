import { type ImportEntry, type ItemPayload, uuidv7 } from "@pm/vault";

export type ImportPlan = {
  /** Folders to create; existing folders are matched by exact name and not listed. */
  folders: { id: string; name: string }[];
  items: { id: string; folderId: string | null; payload: ItemPayload }[];
};

/**
 * Fixes every id up front, so retrying the same plan after an ambiguous failure can never
 * create duplicates: the server rejects an id it already has.
 */
export function planImport(
  entries: ImportEntry[],
  existingFolders: { id: string; name: string }[],
  nowMs: number,
): ImportPlan {
  const byName = new Map(existingFolders.map((f) => [f.name, f.id]));
  const folders: ImportPlan["folders"] = [];
  const folderIdFor = (name: string | null): string | null => {
    if (name === null) return null;
    let id = byName.get(name);
    if (id === undefined) {
      id = uuidv7(nowMs);
      byName.set(name, id);
      folders.push({ id, name });
    }
    return id;
  };
  const items = entries.map((entry) => ({
    id: uuidv7(nowMs),
    folderId: folderIdFor(entry.folderName),
    payload: entry.payload,
  }));
  return { folders, items };
}
