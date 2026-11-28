export type TokenStore = {
  get(): string | null;
  set(token: string | null): void;
};

export function memoryTokenStore(initial: string | null = null): TokenStore {
  let token = initial;
  return {
    get: () => token,
    set: (next) => {
      token = next;
    },
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const SESSION_KEY = "pm.session";

export function localStorageTokenStore(storage: StorageLike, key = SESSION_KEY): TokenStore {
  return {
    get: () => storage.getItem(key),
    set: (token) => {
      if (token === null) storage.removeItem(key);
      else storage.setItem(key, token);
    },
  };
}
