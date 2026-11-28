import { describe, expect, test } from "vitest";
import { ConflictError, NetworkError, planImport, VaultLockedError } from "../src/index";
import { loginPayload, makeClient, signedInClient, useServer } from "./helpers";

const env = useServer();
type Store = import("../src/index").VaultStore;
const unlocked = (store: Store) => {
  const snap = store.getSnapshot();
  if (snap.state !== "unlocked") throw new Error(`expected unlocked, got ${snap.state}`);
  return snap;
};
const payloadOf = (item: import("../src/index").VaultItem) => {
  if (item.status !== "ok") throw new Error("corrupt item");
  return item.payload;
};

describe("editing items", () => {
  test("a changed password moves the old one into history, capped at 10", async () => {
    const a = await signedInClient(env);
    let item = await a.store.createItem(loginPayload("Bank", "pw-0"));
    item = await a.store.updateItem(item.id, { ...payloadOf(item), notes: "only notes" }, null);
    const first = payloadOf(item);
    expect(first.type === "login" && first.passwordHistory).toEqual([]);
    for (let i = 1; i <= 11; i++) {
      const current = payloadOf(item);
      if (current.type !== "login") throw new Error("login expected");
      item = await a.store.updateItem(
        item.id,
        { ...current, login: { ...current.login, password: `pw-${i}` } },
        null,
      );
    }
    const final = payloadOf(item);
    if (final.type !== "login") throw new Error("login expected");
    expect(final.passwordHistory).toHaveLength(10);
    expect(final.passwordHistory[0]?.password).toBe("pw-10");
  });

  test("a stale edit raises ConflictError; 'mine' overwrites the server", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared"));
    await b.store.sync();
    await b.store.updateItem(item.id, { ...payloadOf(item), name: "Edited by B" }, null);
    const error = await a.store
      .updateItem(item.id, { ...payloadOf(item), name: "Edited by A" }, null)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    const conflict = (error as ConflictError).conflict;
    if (conflict.kind !== "item") throw new Error("item conflict expected");
    expect(payloadOf(conflict.theirs).name).toBe("Edited by B");
    await a.store.resolveConflict(error as ConflictError, "mine");
    await b.store.sync();
    const onB = unlocked(b.store).items.find((i) => i.id === item.id);
    expect(onB && payloadOf(onB).name).toBe("Edited by A");
  });

  test("'theirs' accepts the server version locally", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared"));
    await b.store.sync();
    await b.store.updateItem(item.id, { ...payloadOf(item), name: "B wins" }, null);
    const error = (await a.store
      .updateItem(item.id, { ...payloadOf(item), name: "A loses" }, null)
      .catch((e: unknown) => e)) as ConflictError;
    await a.store.resolveConflict(error, "theirs");
    const onA = unlocked(a.store).items.find((i) => i.id === item.id);
    expect(onA && payloadOf(onA).name).toBe("B wins");
  });
});

describe("trash", () => {
  test("trash, restore and permanent delete; other devices get a full snapshot", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const keep = await a.store.createItem(loginPayload("Keep"));
    const gone = await a.store.createItem(loginPayload("Gone"));
    await b.store.sync();
    expect((await a.store.trashItem(gone.id)).deletedAt).not.toBeNull();
    expect((await a.store.restoreItem(gone.id)).deletedAt).toBeNull();
    await a.store.trashItem(gone.id);
    await a.store.purgeItem(gone.id);
    expect(unlocked(a.store).items.map((i) => i.id)).toEqual([keep.id]);
    await b.store.sync();
    expect(unlocked(b.store).items.map((i) => i.id)).toEqual([keep.id]);
  });
});

describe("folders", () => {
  test("create, rename with conflict detection, delete moves items out", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const folder = await a.store.createFolder("Work");
    expect(folder.name).toBe("Work");
    const item = await a.store.createItem(loginPayload("In folder"), folder.id);
    await b.store.sync();
    await b.store.renameFolder(folder.id, "Job");
    const error = await a.store.renameFolder(folder.id, "Office").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).conflict).toMatchObject({
      kind: "folder",
      theirs: { name: "Job" },
    });
    await a.store.deleteFolder(folder.id);
    const snap = unlocked(a.store);
    expect(snap.items.find((i) => i.id === item.id)?.folderId).toBeNull();
    expect(snap.folders.find((f) => f.id === folder.id)?.deletedAt).not.toBeNull();
  });
});

describe("import", () => {
  const entries = (names: string[], folderName: string | null = "Imported") =>
    names.map((name, i) => ({ payload: loginPayload(name), folderName, line: i + 2 }));

  test("creates missing folders and items in one batch and logs an import event", async () => {
    const a = await signedInClient(env);
    const plan = planImport(entries(["One", "Two"]), [], Date.now());
    const imported = await a.store.importEntries(plan);
    expect(imported).toHaveLength(2);
    const snap = unlocked(a.store);
    expect(snap.items).toHaveLength(2);
    const folder = snap.folders.find((f) => f.name === "Imported");
    expect(snap.items.every((i) => i.folderId === folder?.id)).toBe(true);
    const events = await a.api.events();
    expect(events.filter((e) => e.type === "import")).toHaveLength(1);
  });

  test("retrying the same plan after a lost batch response creates no duplicates", async () => {
    let dropNextBatchResponse = true;
    const lossyFetch: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (dropNextBatchResponse && url.includes("/items/batch")) {
        dropNextBatchResponse = false;
        throw new TypeError("connection reset"); // the server committed; the client never hears
      }
      return response;
    };
    const a = await signedInClient(env, { fetch: lossyFetch });
    const plan = planImport(entries(["One", "Two", "Three"]), [], Date.now());
    await expect(a.store.importEntries(plan)).rejects.toBeInstanceOf(NetworkError);
    const retried = await a.store.importEntries(plan);
    expect(retried.map((i) => i.id).sort()).toEqual(plan.items.map((i) => i.id).sort());
    const snap = unlocked(a.store);
    expect(snap.items).toHaveLength(3);
    expect(snap.folders.filter((f) => f.name === "Imported")).toHaveLength(1);
  });

  test("a failed batch keeps created folders and the same plan succeeds later", async () => {
    let failNextBatch = true;
    const flakyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (failNextBatch && url.includes("/items/batch")) {
        failNextBatch = false;
        throw new TypeError("offline"); // nothing reached the server
      }
      return fetch(input, init);
    };
    const a = await signedInClient(env, { fetch: flakyFetch });
    const plan = planImport(entries(["One"]), [], Date.now());
    await expect(a.store.importEntries(plan)).rejects.toBeInstanceOf(NetworkError);
    expect(unlocked(a.store).folders.filter((f) => f.name === "Imported")).toHaveLength(1);
    await a.store.importEntries(plan);
    const snap = unlocked(a.store);
    expect(snap.items).toHaveLength(1);
    expect(snap.folders.filter((f) => f.name === "Imported")).toHaveLength(1);
  });

  test("a sync failure after the committed batch does not fail the import", async () => {
    let failBatch = true;
    let failSync = false;
    const flakyFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (failBatch && url.includes("/items/batch")) {
        failBatch = false;
        throw new TypeError("offline");
      }
      if (failSync && /\/sync(\?|$)/.test(url)) {
        return new Response(JSON.stringify({ error: "rate_limited" }), {
          status: 429,
          headers: { "content-type": "application/json" },
        });
      }
      return fetch(input, init);
    };
    const a = await signedInClient(env, { fetch: flakyFetch });
    const plan = planImport(entries(["One"]), [], Date.now());
    await expect(a.store.importEntries(plan)).rejects.toBeInstanceOf(NetworkError);
    failSync = true; // the retry hits a folder conflict, commits the batch, then syncs
    await expect(a.store.importEntries(plan)).resolves.toHaveLength(1);
    expect(unlocked(a.store).items).toHaveLength(1);
  });

  test("refuses more than the server limit before sending anything", async () => {
    const a = await signedInClient(env);
    const plan = planImport(
      Array.from({ length: 5001 }, (_, i) => ({
        payload: loginPayload(`x${i}`),
        folderName: null,
        line: i + 2,
      })),
      [],
      Date.now(),
    );
    await expect(a.store.importEntries(plan)).rejects.toBeInstanceOf(RangeError);
  });

  test("exportSnapshot holds live items and folders only", async () => {
    const a = await signedInClient(env);
    const folder = await a.store.createFolder("Keep");
    await a.store.createItem(loginPayload("Live"), folder.id);
    const trashed = await a.store.createItem(loginPayload("Trashed"));
    await a.store.trashItem(trashed.id);
    const gone = await a.store.createFolder("Gone");
    await a.store.deleteFolder(gone.id);
    const snapshot = a.store.exportSnapshot();
    expect(snapshot.items.map((i) => i.payload.name)).toEqual(["Live"]);
    expect(snapshot.items[0]?.folderId).toBe(folder.id);
    expect(snapshot.folders).toEqual([{ id: folder.id, name: "Keep" }]);
    a.store.lock();
    expect(() => a.store.exportSnapshot()).toThrow(VaultLockedError);
  });
});

describe("account operations", () => {
  test("updated settings apply to auto-lock immediately", async () => {
    const a = await signedInClient(env);
    await a.store.updateSettings({ defaultUriMatch: "host", lockTimeoutMinutes: 1 });
    expect(unlocked(a.store).settings).toEqual({ defaultUriMatch: "host", lockTimeoutMinutes: 1 });
    a.clock.advance(61_000);
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "timeout" });
  });

  test("reauth reopens the window for sensitive operations", async () => {
    const a = await signedInClient(env);
    env.serverClock.now += 6 * 60_000;
    await expect(a.api.totpSetup()).rejects.toMatchObject({ code: "reauth_required" });
    expect(await a.store.reauth(a.password)).toEqual({ status: "ok" });
    await expect(a.api.totpSetup()).resolves.toBeTruthy();
  });

  test("changing the password keeps this store unlocked and syncing", async () => {
    const a = await signedInClient(env);
    await a.store.createItem(loginPayload("Survives"));
    await a.store.changePassword("a brand new master password");
    await a.store.sync();
    expect(unlocked(a.store).items).toHaveLength(1);
    a.store.lock();
    await a.store.unlock("a brand new master password");
    expect(unlocked(a.store).items).toHaveLength(1);
  });

  test("locks a store that shares the session when the password changes elsewhere", async () => {
    const tab1 = await signedInClient(env);
    const tab2 = makeClient(env, { tokens: tab1.tokens });
    await tab2.store.unlock(tab1.password);
    await tab1.store.changePassword("a brand new master password");
    await tab2.store.sync();
    expect(tab2.store.getSnapshot()).toEqual({ state: "locked", reason: "password-changed" });
    await tab2.store.unlock("a brand new master password");
    expect(tab2.store.getSnapshot().state).toBe("unlocked");
  });

  test("a sync delayed across changePassword does not lock the changing device", async () => {
    let held: Promise<void> | null = null;
    const gated: typeof fetch = async (input, init) => {
      const gate = String(input).includes("/sync") ? held : null;
      const response = await fetch(input, init);
      if (gate) await gate;
      return response;
    };
    const a = await signedInClient(env, { fetch: gated });
    let release: () => void = () => {};
    held = new Promise<void>((r) => {
      release = r;
    });
    const syncing = a.store.sync();
    await new Promise((r) => setTimeout(r, 100));
    held = null;
    await a.store.changePassword("a brand new master password");
    release();
    await syncing;
    expect(a.store.getSnapshot().state).toBe("unlocked");
  });

  test("deleteAccount signs out for good", async () => {
    const a = await signedInClient(env);
    await a.store.deleteAccount();
    expect(a.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(a.tokens.get()).toBeNull();
    const again = makeClient(env);
    await expect(
      again.store.signIn(a.email, a.password, { name: "x", type: "web" }),
    ).rejects.toMatchObject({ code: "invalid_credentials" });
  });

  test("changes are refused while locked", async () => {
    const a = await signedInClient(env);
    const item = await a.store.createItem(loginPayload("x"));
    a.store.lock();
    await expect(a.store.updateItem(item.id, loginPayload("y"), null)).rejects.toBeInstanceOf(
      VaultLockedError,
    );
    await expect(a.store.createFolder("f")).rejects.toBeInstanceOf(VaultLockedError);
  });
});

describe("review fixes", () => {
  test("resolving 'theirs' never downgrades a newer synced version", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared"));
    await b.store.sync();
    const v2 = await b.store.updateItem(item.id, { ...payloadOf(item), name: "B v2" }, null);
    const error = (await a.store
      .updateItem(item.id, { ...payloadOf(item), name: "A" }, null)
      .catch((e: unknown) => e)) as ConflictError;
    await b.store.updateItem(item.id, { ...payloadOf(v2), name: "B v3" }, null);
    await a.store.sync();
    await a.store.resolveConflict(error, "theirs");
    const onA = unlocked(a.store).items.find((i) => i.id === item.id);
    expect(onA && payloadOf(onA).name).toBe("B v3");
  });

  test("'mine' keeps the other device's current password in history", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared", "P0"));
    await b.store.sync();
    const base = payloadOf(item);
    if (base.type !== "login") throw new Error("login expected");
    await b.store.updateItem(item.id, { ...base, login: { ...base.login, password: "P1" } }, null);
    const error = (await a.store
      .updateItem(item.id, { ...base, name: "Renamed by A" }, null)
      .catch((e: unknown) => e)) as ConflictError;
    expect(error).toBeInstanceOf(ConflictError);
    const resolved = await a.store.resolveConflict(error, "mine");
    if (!("status" in resolved)) throw new Error("item expected");
    const result = payloadOf(resolved);
    if (result.type !== "login") throw new Error("login expected");
    expect(result.name).toBe("Renamed by A");
    expect(result.login.password).toBe("P0");
    expect(result.passwordHistory.map((h) => h.password)).toContain("P1");
  });

  test("deleteFolder waits past a sync that started before the delete", async () => {
    let held: Promise<void> | null = null;
    const gated: typeof fetch = async (input, init) => {
      const gate = String(input).includes("/sync") ? held : null;
      const response = await fetch(input, init);
      if (gate) await gate;
      return response;
    };
    const a = await signedInClient(env, { fetch: gated });
    const folder = await a.store.createFolder("Work");
    const item = await a.store.createItem(loginPayload("In folder"), folder.id);
    let release: () => void = () => {};
    held = new Promise<void>((r) => {
      release = r;
    });
    const stale = a.store.sync();
    await new Promise((r) => setTimeout(r, 100));
    const deleting = a.store.deleteFolder(folder.id);
    await new Promise((r) => setTimeout(r, 100));
    held = null;
    release();
    await stale;
    await deleting;
    expect(unlocked(a.store).items.find((i) => i.id === item.id)?.folderId).toBeNull();
  });

  test("a conflict from a previous session cannot be resolved", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared"));
    await b.store.sync();
    await b.store.updateItem(item.id, { ...payloadOf(item), name: "B" }, null);
    const error = (await a.store
      .updateItem(item.id, { ...payloadOf(item), name: "A" }, null)
      .catch((e: unknown) => e)) as ConflictError;
    a.store.lock();
    await a.store.unlock(a.password);
    await expect(a.store.resolveConflict(error, "mine")).rejects.toBeInstanceOf(VaultLockedError);
  });

  test("a ConflictError does not expose or serialize the session", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared"));
    await b.store.sync();
    await b.store.updateItem(item.id, { ...payloadOf(item), name: "B" }, null);
    const error = (await a.store
      .updateItem(item.id, { ...payloadOf(item), name: "A" }, null)
      .catch((e: unknown) => e)) as ConflictError;
    expect(error).toBeInstanceOf(ConflictError);
    const json = JSON.stringify(error);
    expect(json).not.toContain("userKey");
    expect(json).not.toContain("privateKey");
    expect(Object.keys(error).sort()).toEqual(["conflict", "name"]);
  });
});
