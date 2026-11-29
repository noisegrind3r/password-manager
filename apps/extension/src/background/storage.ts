import type { CachedVault, TokenStore, VaultCache } from "@pm/client";
import { z } from "zod";

/** The subset of chrome.storage.StorageArea the adapter uses (also implemented by the test fake). */
export type StorageAreaLike = {
  get(keys?: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  setAccessLevel?(opts: { accessLevel: string }): Promise<void>;
};

/** Account keys as base64. Held in session storage only, never on disk. */
export type StoredKeys = { userKey: string; publicKey: string; privateKey: string };

const base64 = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/);
const StoredKeysSchema = z.object({ userKey: base64, publicKey: base64, privateKey: base64 });

/** Structural check only: the records stay opaque ciphertext until VaultStore opens them. */
const CachedVaultSchema = z.object({
  userId: z.string(),
  email: z.string(),
  role: z.string(),
  account: z.object({}).loose(),
  revision: z.number(),
  items: z.array(z.object({}).loose()),
  folders: z.array(z.object({}).loose()),
});

/** Anything unreadable on disk is treated as absent. */
function readCache(value: unknown): CachedVault | null {
  return CachedVaultSchema.safeParse(value).success ? (value as CachedVault) : null;
}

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
  let cache = readCache(stored.cache);

  // One chain so writes reach disk in call order; a failed write must not block later ones.
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (write: () => Promise<void>): Promise<void> => {
    const next = queue.then(write);
    queue = next.catch(() => undefined);
    return next;
  };
  const persist = (key: string, value: unknown): Promise<void> =>
    enqueue(() => (value === null ? area.local.remove(key) : area.local.set({ [key]: value })));
  // The synchronous setters cannot report a failed write; the in-memory value stays authoritative.
  const persistQuietly = (key: string, value: unknown): void => {
    persist(key, value).catch(() => {});
  };

  return {
    tokens: {
      get: () => token,
      set(next) {
        token = next;
        persistQuietly("token", next);
      },
    },
    cache: {
      load: () => cache,
      save(vault) {
        cache = vault;
        persistQuietly("cache", vault);
      },
      clear() {
        cache = null;
        persistQuietly("cache", null);
      },
    },
    serverUrl: () => serverUrl,
    setServerUrl(url) {
      serverUrl = url;
      return persist("serverUrl", url);
    },
    async loadKeys() {
      const { keys } = await area.session.get("keys");
      const parsed = StoredKeysSchema.safeParse(keys);
      return parsed.success ? parsed.data : null;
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
