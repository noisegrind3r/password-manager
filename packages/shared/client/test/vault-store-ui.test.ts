import { describe, expect, test } from "vitest";
import { ConflictError } from "../src/index";
import { DEVICE, loginPayload, makeClient, signedInClient, useServer } from "./helpers";

const env = useServer();
type Store = import("../src/index").VaultStore;
const unlocked = (store: Store) => {
  const snap = store.getSnapshot();
  if (snap.state !== "unlocked") throw new Error(`expected unlocked, got ${snap.state}`);
  return snap;
};

describe("updateItem with an expected revision", () => {
  test("raises a conflict when the record changed after editing started, even after a sync", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared"));
    const editingFrom = item.revision;
    await b.store.sync();
    await b.store.updateItem(item.id, loginPayload("Edited by B"), null);
    await a.store.sync(); // the editor's background sync already pulled B's version
    const error = await a.store
      .updateItem(item.id, loginPayload("Edited by A"), null, editingFrom)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
  });

  test("without an expected revision the cached one is used, as before", async () => {
    const a = await signedInClient(env);
    const item = await a.store.createItem(loginPayload("Mine"));
    const updated = await a.store.updateItem(item.id, loginPayload("Mine 2"), null);
    expect(updated.revision).toBeGreaterThan(item.revision);
  });
});

/** Wraps fetch so requests whose URL matches are held until release() is called. */
function gate(pattern: string) {
  let holding = false;
  let release: () => void = () => {};
  let held: Promise<void> = Promise.resolve();
  let arrived: () => void = () => {};
  let arrival: Promise<void> = new Promise((r) => {
    arrived = r;
  });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (holding && url.includes(pattern)) {
      holding = false;
      arrived();
      await held;
    }
    return fetch(input, init);
  };
  return {
    fetch: fetchFn,
    arm() {
      holding = true;
      held = new Promise((r) => {
        release = r;
      });
      arrival = new Promise((r) => {
        arrived = r;
      });
    },
    arrived: () => arrival,
    release: () => release(),
  };
}

describe("token identity", () => {
  test("another tab signing out and in during a request locks instead of signing out", async () => {
    const g = gate("/sync");
    const a = await signedInClient(env, { fetch: g.fetch });
    const other = makeClient(env, { tokens: a.tokens });
    await other.store.unlock(a.password);
    g.arm();
    const pending = a.store.sync().catch(() => {});
    await g.arrived();
    await other.store.signOut();
    const again = await other.store.signIn(a.email, a.password, DEVICE);
    expect(again.status).toBe("ok");
    g.release();
    await pending;
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "manual" });
  });

  test("signing in while a call of the old session is in flight keeps the new session", async () => {
    const g = gate("/sync");
    const a = await signedInClient(env, { fetch: g.fetch });
    await a.store.createItem(loginPayload("Kept"));
    g.arm();
    const pending = a.store.sync().catch(() => {});
    await g.arrived();
    const result = await a.store.signIn(a.email, a.password, DEVICE);
    expect(result.status).toBe("ok");
    g.release();
    await pending;
    expect(unlocked(a.store).items).toHaveLength(1);
  });

  test("a failed re-open after signing in over an open session leaves the store locked", async () => {
    let fail = false;
    const failing: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (fail && url.includes("/sync")) throw new TypeError("network down");
      return fetch(input, init);
    };
    const a = await signedInClient(env, { fetch: failing });
    await a.store.createItem(loginPayload("Secret"));
    fail = true;
    await a.store.signIn(a.email, a.password, DEVICE).catch(() => {});
    expect(a.store.getSnapshot().state).toBe("locked");
  });
});
