import type { CachedVault, TokenStore, VaultCache } from "@pm/client";

/** The subset of chrome.storage.StorageArea the adapter uses (also implemented by the test fake). */
export type StorageAreaLike = {
  get(keys?: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  setAccessLevel?(opts: { accessLevel: string }): Promise<void>;
};

/** Account keys as base64. Held in session storage only, never on disk. */
export type StoredKeys = { userKey: string; publicKey: string; privateKey: string };

export type ExtensionStorage = {
  tokens: TokenStore;
  cache: VaultCache;
  serverUrl(): string | null;
  setServerUrl(url: string | null): Promise<void>;
  loadKeys(): Promise<StoredKeys | null>;
  saveKeys(keys: StoredKeys): Promise<void>;
  clearKeys(): Promise<void>;
  /** Removes token and cache, keeps serverUrl. */
  clearAccount(): Promise<void>;
  /** Resolves once every queued write has reached storage. */
  flush(): Promise<void>;
};

export async function openStorage(area: {
  local: StorageAreaLike;
  session: StorageAreaLike;
}): Promise<ExtensionStorage> {
  await area.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
  const stored = await area.local.get(["serverUrl", "token", "cache"]);
  let serverUrl = typeof stored.serverUrl === "string" ? stored.serverUrl : null;
  let token = typeof stored.token === "string" ? stored.token : null;
  let cache = (stored.cache as CachedVault | undefined) ?? null;

  // One chain so writes reach disk in call order; a failed write must not block later ones.
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (write: () => Promise<void>): Promise<void> => {
    const next = queue.then(write);
    queue = next.catch(() => undefined);
    return next;
  };
  const persist = (key: string, value: unknown): Promise<void> =>
    enqueue(() => (value === null ? area.local.remove(key) : area.local.set({ [key]: value })));

  return {
    tokens: {
      get: () => token,
      set(next) {
        token = next;
        void persist("token", next);
      },
    },
    cache: {
      load: () => cache,
      save(vault) {
        cache = vault;
        void persist("cache", vault);
      },
      clear() {
        cache = null;
        void persist("cache", null);
      },
    },
    serverUrl: () => serverUrl,
    setServerUrl(url) {
      serverUrl = url;
      return persist("serverUrl", url);
    },
    async loadKeys() {
      const { keys } = await area.session.get("keys");
      return (keys as StoredKeys | undefined) ?? null;
    },
    saveKeys: (keys) => area.session.set({ keys }),
    clearKeys: () => area.session.remove("keys"),
    async clearAccount() {
      token = null;
      cache = null;
      await Promise.all([persist("token", null), persist("cache", null)]);
    },
    flush: () => queue,
  };
}
