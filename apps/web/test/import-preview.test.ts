import type { ImportEntry, ItemPayload } from "@pm/vault";
import { describe, expect, test } from "vitest";
import { buildPreview, selectEntries } from "../src/features/transfer/import-preview";

const login = (name: string, username: string): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name,
  favorite: false,
  login: { username, uris: [{ uri: "https://example.com", match: "domain" }] },
  passwordHistory: [],
});
const note: ItemPayload = { schemaVersion: 1, type: "note", name: "N", favorite: false };
const entries: ImportEntry[] = [
  { payload: login("A", "alice"), folderName: "Work", line: 2 },
  { payload: login("B", "bob"), folderName: "New", line: 3 },
  { payload: note, folderName: "New", line: 4 },
];

describe("buildPreview", () => {
  test("counts types, folders, new folders and duplicates against the vault", () => {
    const preview = buildPreview(
      { entries, errors: [{ line: 5, reason: "invalid" }] },
      { payloads: [login("Old", "ALICE")], folderNames: ["Work"] },
    );
    expect(preview).toMatchObject({
      logins: 2,
      notes: 1,
      folderNames: ["Work", "New"],
      newFolderNames: ["New"],
    });
    expect(preview.duplicates).toEqual(new Set([0]));
    expect(selectEntries(preview, true).map((e) => e.line)).toEqual([3, 4]);
    expect(selectEntries(preview, false).map((e) => e.line)).toEqual([2, 3, 4]);
  });
});
