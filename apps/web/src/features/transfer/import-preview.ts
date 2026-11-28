import { findDuplicates, type ImportEntry, type ImportError, type ItemPayload } from "@pm/vault";

export type ImportPreview = {
  entries: ImportEntry[];
  errors: ImportError[];
  duplicates: Set<number>;
  logins: number;
  notes: number;
  folderNames: string[];
  newFolderNames: string[];
};

export function buildPreview(
  parsed: { entries: ImportEntry[]; errors: ImportError[] },
  vault: { payloads: ItemPayload[]; folderNames: string[] },
): ImportPreview {
  const folderNames = [
    ...new Set(parsed.entries.flatMap((e) => (e.folderName === null ? [] : [e.folderName]))),
  ];
  const existing = new Set(vault.folderNames);
  return {
    entries: parsed.entries,
    errors: parsed.errors,
    duplicates: findDuplicates(parsed.entries, vault.payloads),
    logins: parsed.entries.filter((e) => e.payload.type === "login").length,
    notes: parsed.entries.filter((e) => e.payload.type === "note").length,
    folderNames,
    newFolderNames: folderNames.filter((name) => !existing.has(name)),
  };
}

export function selectEntries(preview: ImportPreview, skipDuplicates: boolean): ImportEntry[] {
  return skipDuplicates
    ? preview.entries.filter((_, i) => !preview.duplicates.has(i))
    : preview.entries;
}
