import type { VaultItem } from "@pm/client";

/** Content signature of everything the audit reads, stable across re-published identical snapshots. */
export function auditSignature(items: readonly VaultItem[]): string {
  return items
    .filter((item) => item.status === "ok")
    .map((item) => `${item.id}:${item.revision}:${item.deletedAt ?? ""}`)
    .sort()
    .join("|");
}
