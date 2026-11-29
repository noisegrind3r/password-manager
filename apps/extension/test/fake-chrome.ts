import type { StorageAreaLike } from "../src/background/storage";

export type FakeStorageArea = StorageAreaLike & {
  data: Record<string, unknown>;
  accessLevelCalls: { accessLevel: string }[];
};

/** In-memory stand-in for a chrome.storage area; records setAccessLevel calls. */
export function fakeStorageArea(initial: Record<string, unknown> = {}): FakeStorageArea {
  const data: Record<string, unknown> = { ...initial };
  const accessLevelCalls: { accessLevel: string }[] = [];
  return {
    data,
    accessLevelCalls,
    async get(keys) {
      const names = keys === undefined ? Object.keys(data) : Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of names) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v);
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
    async setAccessLevel(opts) {
      accessLevelCalls.push(opts);
    },
  };
}
