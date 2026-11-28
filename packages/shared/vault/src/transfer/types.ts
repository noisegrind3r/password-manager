import type { ItemPayload } from "../payload";

export type ImportErrorReason = "name_too_long" | "notes_too_long" | "field_too_long" | "invalid";
export type ImportEntry = { payload: ItemPayload; folderName: string | null; line: number };
export type ImportError = { line: number; reason: ImportErrorReason };
export type ImportParseResult = { entries: ImportEntry[]; errors: ImportError[] };
export type ExportSnapshot = {
  folders: { id: string; name: string }[];
  items: { folderId: string | null; payload: ItemPayload }[];
};

/** The file as a whole is not a recognised export. */
export class ImportFormatError extends Error {
  constructor(message = "unrecognised import file") {
    super(message);
    this.name = "ImportFormatError";
  }
}

/** Wrong pm-export password or damaged ciphertext — deliberately indistinguishable. */
export class ExportPasswordError extends Error {
  constructor() {
    super("wrong export password or damaged file");
    this.name = "ExportPasswordError";
  }
}
