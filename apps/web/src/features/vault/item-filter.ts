import type { VaultItem } from "@pm/client";

export type VaultView = "all" | "favorites" | "folder" | "trash";

const norm = (text: string) => text.toLocaleLowerCase("ru");

function matches(item: VaultItem, needle: string): boolean {
  if (item.status !== "ok") return false;
  const { payload } = item;
  if (norm(payload.name).includes(needle)) return true;
  if (payload.type !== "login") return false;
  const { username, uris } = payload.login;
  return (
    norm(username ?? "").includes(needle) || uris.some((entry) => norm(entry.uri).includes(needle))
  );
}

function inView(item: VaultItem, view: VaultView, folderId: string | undefined): boolean {
  if (view === "trash") return item.deletedAt !== null;
  if (item.deletedAt !== null) return false;
  if (view === "favorites") return item.status === "ok" && item.payload.favorite;
  if (view === "folder") return item.folderId === folderId;
  return true;
}

const isFavorite = (item: VaultItem) => item.status === "ok" && item.payload.favorite;
const nameOf = (item: VaultItem) => (item.status === "ok" ? item.payload.name : "");

/** Corrupt items show only in "all" and "trash" and never match a non-empty query. */
export function filterItems(
  items: readonly VaultItem[],
  view: VaultView,
  query: string,
  folderId?: string,
): VaultItem[] {
  const needle = norm(query.trim());
  return items
    .filter((item) => {
      if (item.status === "corrupt" && (view === "favorites" || view === "folder")) return false;
      return inView(item, view, folderId) && (needle === "" || matches(item, needle));
    })
    .sort((a, b) => {
      const favorite = Number(isFavorite(b)) - Number(isFavorite(a));
      return favorite !== 0 ? favorite : nameOf(a).localeCompare(nameOf(b), "ru");
    });
}
