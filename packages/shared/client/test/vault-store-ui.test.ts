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

describe("token identity", () => {
  test("another tab signing out and in during a request locks instead of signing out", async () => {
    const a = await signedInClient(env);
    const other = makeClient(env, { tokens: a.tokens });
    await other.store.unlock(a.password);
    await other.store.signOut();
    const again = await other.store.signIn(a.email, a.password, DEVICE);
    expect(again.status).toBe("ok");
    await a.store.sync().catch(() => {});
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "manual" });
  });

  test("signing in while unlocked replaces the session cleanly", async () => {
    const a = await signedInClient(env);
    await a.store.createItem(loginPayload("Kept"));
    const result = await a.store.signIn(a.email, a.password, DEVICE);
    expect(result.status).toBe("ok");
    expect(unlocked(a.store).items).toHaveLength(1);
  });
});
