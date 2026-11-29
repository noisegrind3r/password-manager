import type { FolderRecord, ItemRecord, Role, SyncAccount } from "@pm/api";

export type CachedVault = {
  userId: string;
  email: string;
  role: Role;
  account: SyncAccount;
  revision: number;
  items: ItemRecord[];
  folders: FolderRecord[];
};

/** Persists encrypted sync state; synchronous so VaultStore stays simple (owners mirror to disk). */
export type VaultCache = {
  load(): CachedVault | null;
  save(vault: CachedVault): void;
  clear(): void;
};

export function memoryVaultCache(initial: CachedVault | null = null): VaultCache {
  let value = initial;
  return {
    load: () => value,
    save: (vault) => {
      value = vault;
    },
    clear: () => {
      value = null;
    },
  };
}
