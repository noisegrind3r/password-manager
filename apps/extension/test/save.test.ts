import { ConflictError, NetworkError, VaultLockedError } from "@pm/client";
import type { ItemPayload } from "@pm/vault";
import { describe, expect, test, vi } from "vitest";
import { commitSave, createDraft, type SaveStore } from "../src/background/save";

const login = (name: string, username: string, password: string, uri: string): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name,
  favorite: true,
  notes: "keep me",
  login: { username, password, uris: [{ uri, match: "domain" }] },
  passwordHistory: [],
});

const item = (id: string, payload: ItemPayload, folderId: string | null = null) => ({
  id,
  type: payload.type,
  folderId,
  revision: 1,
  createdAt: "",
  updatedAt: "",
  deletedAt: null,
  status: "ok" as const,
  payload,
});

const conflict = () =>
  new ConflictError({ kind: "item", id: "x", mine: {}, theirs: {}, theirsRecord: {} } as never, {});

function fakeStore(items: ReturnType<typeof item>[], opts: { state?: string } = {}) {
  const throws: { create: unknown[]; update: unknown[] } = { create: [], update: [] };
  const created: { payload: ItemPayload; folderId: string | null }[] = [];
  const updated: { id: string; payload: ItemPayload; folderId: string | null }[] = [];
  const sync = vi.fn(async () => {});
  const store = {
    getSnapshot: () =>
      ({
        state: opts.state ?? "unlocked",
        online: true,
        settings: { defaultUriMatch: "domain", lockTimeoutMinutes: 15 },
        items,
      }) as never,
    createItem: vi.fn(async (payload: ItemPayload, folderId: string | null = null) => {
      const error = throws.create.shift();
      if (error) throw error;
      created.push({ payload, folderId });
      return item("new-id", payload, folderId) as never;
    }),
    updateItem: vi.fn(async (id: string, payload: ItemPayload, folderId: string | null) => {
      const error = throws.update.shift();
      if (error) throw error;
      updated.push({ id, payload, folderId });
      return item(id, payload, folderId) as never;
    }),
    sync,
  } satisfies SaveStore;
  return { store, throws, created, updated, sync };
}

const URL_ = "https://app.site.com/login?next=/home#x";

describe("commitSave", () => {
  test("save creates a login named by host with the page uri and no folder", async () => {
    const f = fakeStore([]);
    expect(
      await commitSave(f.store, { url: URL_, username: "alice", password: "pw" }, null),
    ).toEqual({ ok: true });
    expect(f.created).toEqual([
      {
        folderId: null,
        payload: {
          schemaVersion: 1,
          type: "login",
          name: "app.site.com",
          favorite: false,
          login: {
            username: "alice",
            password: "pw",
            uris: [{ uri: "https://app.site.com/login", match: "domain" }],
          },
          passwordHistory: [],
        },
      },
    ]);
  });

  test("update keeps other fields and the folder and changes only the password", async () => {
    const old = login("Site", "alice", "old", "https://app.site.com");
    const f = fakeStore([item("i1", old, "F1")]);
    expect(
      await commitSave(f.store, { url: URL_, username: "Alice", password: "new" }, null),
    ).toEqual({ ok: true });
    expect(f.updated).toEqual([
      {
        id: "i1",
        folderId: "F1",
        payload: { ...old, login: { ...(old as { login: object }).login, password: "new" } },
      },
    ]);
    expect(f.created).toEqual([]);
  });

  test("draft renames to the host and sets the username", async () => {
    const draft = login("Сгенерированный пароль · app.site.com", "", "gen", "https://app.site.com");
    const f = fakeStore([item("d1", draft)]);
    expect(
      await commitSave(
        f.store,
        { url: URL_, username: "bob", password: "gen" },
        { id: "d1", password: "gen" },
      ),
    ).toEqual({ ok: true });
    expect(f.updated).toHaveLength(1);
    expect(f.updated[0]?.payload).toMatchObject({
      name: "app.site.com",
      login: { username: "bob", password: "gen" },
    });
  });

  test("a conflict syncs once and retries", async () => {
    const f = fakeStore([item("i1", login("Site", "alice", "old", "https://app.site.com"))]);
    f.throws.update.push(conflict());
    expect(
      await commitSave(f.store, { url: URL_, username: "alice", password: "new" }, null),
    ).toEqual({ ok: true });
    expect(f.sync).toHaveBeenCalledOnce();
    expect(f.updated).toHaveLength(1);
  });

  test("two conflicts answer conflict", async () => {
    const f = fakeStore([item("i1", login("Site", "alice", "old", "https://app.site.com"))]);
    f.throws.update.push(conflict(), conflict());
    expect(
      await commitSave(f.store, { url: URL_, username: "alice", password: "new" }, null),
    ).toEqual({ ok: false, error: "conflict" });
  });

  test("network errors are save_failed, a locked vault is locked", async () => {
    const f = fakeStore([]);
    f.throws.create.push(new NetworkError(new Error("down")));
    expect(await commitSave(f.store, { url: URL_, username: null, password: "pw" }, null)).toEqual({
      ok: false,
      error: "save_failed",
    });
    f.throws.create.push(new VaultLockedError());
    expect(await commitSave(f.store, { url: URL_, username: null, password: "pw" }, null)).toEqual({
      ok: false,
      error: "locked",
    });
  });
});

describe("createDraft", () => {
  test("names the draft after the host", async () => {
    const f = fakeStore([]);
    expect(await createDraft(f.store, { url: URL_, username: null, password: "gen" })).toEqual({
      ok: true,
      id: "new-id",
    });
    expect(f.created[0]?.payload).toMatchObject({
      name: "Сгенерированный пароль · app.site.com",
      login: { password: "gen", uris: [{ uri: "https://app.site.com/login", match: "domain" }] },
    });
  });

  test("a failed create returns no id", async () => {
    const f = fakeStore([]);
    f.throws.create.push(new NetworkError(new Error("down")));
    expect(await createDraft(f.store, { url: URL_, username: null, password: "gen" })).toEqual({
      ok: false,
      error: "save_failed",
    });
  });
});
