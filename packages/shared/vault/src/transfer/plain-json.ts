import type { ExportSnapshot } from "./types";

export type PlainExport = {
  format: "pm-plain";
  version: 1;
  exportedAt: string;
  folders: ExportSnapshot["folders"];
  items: ExportSnapshot["items"];
};

/** Plaintext JSON export: everything, including password history and every URI. */
export function toPlainJson(snapshot: ExportSnapshot, exportedAt: string): string {
  const document: PlainExport = {
    format: "pm-plain",
    version: 1,
    exportedAt,
    folders: snapshot.folders,
    items: snapshot.items,
  };
  return JSON.stringify(document, null, 2);
}
