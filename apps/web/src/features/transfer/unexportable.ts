import type { VaultItem } from "@pm/client";

/** Live records an export leaves out because they cannot be decrypted. */
export function unexportableCount(items: readonly VaultItem[]): number {
  return items.filter((item) => item.deletedAt === null && item.status !== "ok").length;
}
