import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import { instanceSettings } from "../src/db/schema";
import { MINUTE, randomBase64, registerAndLogin, type TestUser, useTestApp } from "./helpers";

const t = useTestApp();
const call = (
  method: "GET" | "POST" | "PUT" | "DELETE",
  url: string,
  user: TestUser,
  payload?: object,
  headers: Record<string, string> = {},
) =>
  t.app.inject({ method, url: `/api/v1${url}`, headers: { ...user.headers, ...headers }, payload });
const newItem = (overrides: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  type: "login",
  folderId: null,
  encryptedItemKey: randomBase64(73),
  encryptedData: randomBase64(200),
  ...overrides,
});
const sync = async (user: TestUser, since?: number) =>
  (await call("GET", since === undefined ? "/sync" : `/sync?since=${since}`, user)).json();

describe("items", () => {
  test("creates an item and returns it in a full sync", async () => {
    const user = await registerAndLogin(t);
    const item = newItem();
    const created = await call("POST", "/items", user, item);
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ ...item, revision: 1, deletedAt: null });
    const snapshot = await sync(user);
    expect(snapshot).toMatchObject({ revision: 1, full: true, folders: [] });
    expect(snapshot.items).toEqual([created.json()]);
    expect(snapshot.account).toMatchObject({
      kdfSalt: user.registration.kdfSalt,
      protectedUserKey: user.registration.protectedUserKey,
      settings: { defaultUriMatch: "domain", lockTimeoutMinutes: 15 },
    });
  });

  test("delta sync returns only later changes", async () => {
    const user = await registerAndLogin(t);
    await call("POST", "/items", user, newItem());
    const b = (await call("POST", "/items", user, newItem())).json();
    expect(await sync(user, 1)).toMatchObject({ full: false, revision: 2, items: [b] });
    expect(await sync(user, 2)).toMatchObject({ full: false, items: [] });
  });

  test("updates use optimistic concurrency", async () => {
    const user = await registerAndLogin(t);
    const item = newItem();
    await call("POST", "/items", user, item);
    const { id, ...fields } = item;
    const change = { ...fields, encryptedData: randomBase64(100) };
    const ok = await call("PUT", `/items/${id}`, user, change, { "if-match": "1" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().revision).toBe(2);
    const stale = await call("PUT", `/items/${id}`, user, change, { "if-match": "1" });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().current).toMatchObject({ id, revision: 2 });
    expect((await call("PUT", `/items/${id}`, user, change)).statusCode).toBe(400);
  });

  test("item ids are unique across users and never leak", async () => {
    const alice = await registerAndLogin(t);
    const bob = await registerAndLogin(t);
    const item = newItem();
    await call("POST", "/items", alice, item);
    const clash = await call("POST", "/items", bob, { ...item, encryptedData: randomBase64(50) });
    expect(clash.statusCode).toBe(409);
    expect(clash.body).not.toContain(item.encryptedData);
    expect((await call("POST", "/items", alice, item)).statusCode).toBe(409);
  });

  test("users cannot see or touch each other's items", async () => {
    const alice = await registerAndLogin(t);
    const bob = await registerAndLogin(t);
    const item = newItem();
    await call("POST", "/items", alice, item);
    const { id, ...fields } = item;
    expect((await sync(bob)).items).toEqual([]);
    expect((await call("PUT", `/items/${id}`, bob, fields, { "if-match": "1" })).statusCode).toBe(
      404,
    );
    expect((await call("DELETE", `/items/${id}`, bob)).statusCode).toBe(404);
    expect((await call("POST", `/items/${id}/restore`, bob)).statusCode).toBe(404);
    expect((await call("DELETE", `/items/${id}?permanent=true`, bob)).statusCode).toBe(404);
    expect((await sync(alice)).items).toHaveLength(1);
  });

  test("rejects oversized encrypted data", async () => {
    const user = await registerAndLogin(t);
    const res = await call(
      "POST",
      "/items",
      user,
      newItem({ encryptedData: randomBase64(70_000) }),
    );
    expect(res.statusCode).toBe(400);
  });
});

describe("folders", () => {
  test("items can live in own folders only; deleting a folder moves its items out", async () => {
    const alice = await registerAndLogin(t);
    const bob = await registerAndLogin(t);
    const folderId = randomUUID();
    expect(
      (await call("POST", "/folders", alice, { id: folderId, encryptedName: randomBase64(60) }))
        .statusCode,
    ).toBe(201);
    const item = (await call("POST", "/items", alice, newItem({ folderId }))).json();
    expect(item.folderId).toBe(folderId);
    expect((await call("POST", "/items", bob, newItem({ folderId }))).statusCode).toBe(400);
    expect(
      (await call("POST", "/items", alice, newItem({ folderId: randomUUID() }))).statusCode,
    ).toBe(400);

    const before = (await sync(alice)).revision;
    expect((await call("DELETE", `/folders/${folderId}`, alice)).statusCode).toBe(204);
    const delta = await sync(alice, before);
    expect(delta.folders).toMatchObject([{ id: folderId }]);
    expect(delta.folders[0].deletedAt).not.toBeNull();
    expect(delta.items).toMatchObject([{ id: item.id, folderId: null }]);
  });

  test("folder renames use optimistic concurrency", async () => {
    const user = await registerAndLogin(t);
    const id = randomUUID();
    await call("POST", "/folders", user, { id, encryptedName: randomBase64(60) });
    const rename = { encryptedName: randomBase64(60) };
    expect(
      (await call("PUT", `/folders/${id}`, user, rename, { "if-match": "1" })).statusCode,
    ).toBe(200);
    expect(
      (await call("PUT", `/folders/${id}`, user, rename, { "if-match": "1" })).statusCode,
    ).toBe(409);
  });
});

describe("trash", () => {
  test("trash, restore and permanent delete", async () => {
    const user = await registerAndLogin(t);
    const item = newItem();
    await call("POST", "/items", user, item);
    const live = newItem();
    await call("POST", "/items", user, live);
    const trashed = await call("DELETE", `/items/${item.id}`, user);
    expect(trashed.statusCode).toBe(200);
    expect(trashed.json().deletedAt).not.toBeNull();
    expect((await call("DELETE", `/items/${live.id}?permanent=true`, user)).statusCode).toBe(409);
    const restored = await call("POST", `/items/${item.id}/restore`, user);
    expect(restored.json().deletedAt).toBeNull();
    await call("DELETE", `/items/${item.id}`, user);
    expect((await call("DELETE", `/items/${item.id}?permanent=true`, user)).statusCode).toBe(204);
    expect((await sync(user)).items.map((i: { id: string }) => i.id)).toEqual([live.id]);
  });

  test("forces a full snapshot after a permanent delete", async () => {
    const user = await registerAndLogin(t);
    const a = newItem();
    const b = newItem();
    await call("POST", "/items", user, a);
    await call("POST", "/items", user, b);
    const seenByOtherDevice = (await sync(user)).revision;
    await call("DELETE", `/items/${a.id}`, user);
    await call("DELETE", `/items/${a.id}?permanent=true`, user);
    const result = await sync(user, seenByOtherDevice);
    expect(result.full).toBe(true);
    expect(result.items.map((i: { id: string }) => i.id)).toEqual([b.id]);
  });

  test("returns a full snapshot when the client is ahead of the server", async () => {
    const user = await registerAndLogin(t);
    const a = newItem();
    await call("POST", "/items", user, a);
    const result = await sync(user, 50);
    expect(result.full).toBe(true);
    expect(result.items.map((i: { id: string }) => i.id)).toEqual([a.id]);
  });
});

describe("concurrency and limits", () => {
  test("concurrent restore and purge never delete a live item", async () => {
    const user = await registerAndLogin(t);
    const item = newItem();
    await call("POST", "/items", user, item);
    await call("DELETE", `/items/${item.id}`, user);
    const [restore, purge] = await Promise.all([
      call("POST", `/items/${item.id}/restore`, user),
      call("DELETE", `/items/${item.id}?permanent=true`, user),
    ]);
    const ids = (await sync(user)).items.map((i: { id: string }) => i.id);
    if (ids.length === 0) {
      expect(purge.statusCode).toBe(204);
      expect(restore.statusCode).toBe(404);
    } else {
      expect(restore.statusCode).toBe(200);
      expect(purge.statusCode).toBe(409);
      expect(ids).toEqual([item.id]);
    }
  });

  test("restoring an item whose folder was deleted clears the folder", async () => {
    const user = await registerAndLogin(t);
    const folderId = randomUUID();
    await call("POST", "/folders", user, { id: folderId, encryptedName: randomBase64(60) });
    const item = newItem({ folderId });
    await call("POST", "/items", user, item);
    await call("DELETE", `/items/${item.id}`, user);
    await call("DELETE", `/folders/${folderId}`, user);
    const restored = await call("POST", `/items/${item.id}/restore`, user);
    expect(restored.json().folderId).toBeNull();
  });

  test("rejects oversized If-Match and since values", async () => {
    const user = await registerAndLogin(t);
    const item = newItem();
    await call("POST", "/items", user, item);
    const { id, ...fields } = item;
    const res = await call("PUT", `/items/${id}`, user, fields, {
      "if-match": "99999999999999999999",
    });
    expect(res.statusCode).toBe(400);
    expect((await call("GET", "/sync?since=99999999999999999999", user)).statusCode).toBe(400);
  });
});

describe("batch", () => {
  test("an import batch needs recent re-authentication and logs one import event", async () => {
    const stale = await registerAndLogin(t);
    t.clock.advance(6 * MINUTE); // past the window opened by login
    const denied = await call("POST", "/items/batch?import=true", stale, { items: [newItem()] });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().code).toBe("reauth_required");

    const user = await registerAndLogin(t); // fresh login: inside the window
    const ok = await call("POST", "/items/batch?import=true", user, {
      items: [newItem(), newItem()],
    });
    expect(ok.statusCode).toBe(201);
    const plain = await call("POST", "/items/batch", user, { items: [newItem()] });
    expect(plain.statusCode).toBe(201);

    const events = (await call("GET", "/account/events", user)).json() as { type: string }[];
    expect(events.filter((e) => e.type === "import")).toHaveLength(1);
  });

  test("creates many items in one revision and is all-or-nothing", async () => {
    const user = await registerAndLogin(t);
    const items = [newItem(), newItem(), newItem({ type: "note" })];
    const res = await call("POST", "/items/batch", user, { items });
    expect(res.statusCode).toBe(201);
    expect(res.json().items.map((i: { revision: number }) => i.revision)).toEqual([1, 1, 1]);

    const dup = newItem();
    expect((await call("POST", "/items/batch", user, { items: [dup, dup] })).statusCode).toBe(400);
    const badFolder = [newItem(), newItem({ folderId: randomUUID() })];
    expect((await call("POST", "/items/batch", user, { items: badFolder })).statusCode).toBe(400);
    expect((await sync(user)).items).toHaveLength(3);
  });
});

describe("access policy", () => {
  test("requires a second factor when the administrator enforces 2FA", async () => {
    const user = await registerAndLogin(t);
    await t.db
      .insert(instanceSettings)
      .values({ id: 1, require2fa: true })
      .onConflictDoUpdate({ target: instanceSettings.id, set: { require2fa: true } });
    const res = await call("GET", "/sync", user);
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("two_factor_setup_required");
    expect((await call("GET", "/account", user)).statusCode).toBe(200);
  });
});
