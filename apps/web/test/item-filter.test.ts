import type { VaultItem } from "@pm/client";
import { expect, test } from "vitest";
import { filterItems } from "../src/features/vault/item-filter";

const base = { type: "login" as const, revision: 1, createdAt: "", updatedAt: "" };
function login(
  id: string,
  name: string,
  extra: Partial<{
    favorite: boolean;
    folderId: string | null;
    deletedAt: string | null;
    username: string;
    uri: string;
  }> = {},
): VaultItem {
  return {
    ...base,
    id,
    folderId: extra.folderId ?? null,
    deletedAt: extra.deletedAt ?? null,
    status: "ok",
    payload: {
      schemaVersion: 1,
      type: "login",
      name,
      favorite: extra.favorite ?? false,
      login: {
        username: extra.username ?? "",
        uris: extra.uri ? [{ uri: extra.uri, match: "domain" }] : [],
      },
      passwordHistory: [],
    },
  } as VaultItem;
}
const corrupt = {
  ...base,
  id: "c",
  folderId: null,
  deletedAt: null,
  status: "corrupt",
} as VaultItem;

const items = [
  login("1", "Почта", { username: "alice", uri: "https://mail.example.com" }),
  login("2", "Банк", { favorite: true, folderId: "f1" }),
  login("3", "Старьё", { deletedAt: "2026-01-01T00:00:00.000Z" }),
  corrupt,
];
const ids = (list: VaultItem[]) => list.map((i) => i.id);

test("search is case-insensitive in Cyrillic and covers login and URL", () => {
  expect(ids(filterItems(items, "all", "почта"))).toEqual(["1"]);
  expect(ids(filterItems(items, "all", " ALICE "))).toEqual(["1"]);
  expect(ids(filterItems(items, "all", "mail.example"))).toEqual(["1"]);
});

test("views", () => {
  expect(ids(filterItems(items, "all", ""))).toEqual(["2", "c", "1"]);
  expect(ids(filterItems(items, "favorites", ""))).toEqual(["2"]);
  expect(ids(filterItems(items, "folder", "", "f1"))).toEqual(["2"]);
  expect(ids(filterItems(items, "trash", ""))).toEqual(["3"]);
});

test("corrupt items are never matched by a non-empty query", () => {
  expect(ids(filterItems(items, "all", "c"))).not.toContain("c");
});
