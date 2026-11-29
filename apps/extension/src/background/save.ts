import { ConflictError, type VaultItem, VaultLockedError, type VaultStore } from "@pm/client";
import { type ItemPayload, newLoginPayload, planSave } from "@pm/vault";
import { t } from "../i18n/t";

export type SaveStore = Pick<VaultStore, "createItem" | "updateItem" | "sync" | "getSnapshot">;
export type SaveResult = { ok: true } | { ok: false; error: "save_failed" | "conflict" | "locked" };

type Pending = { url: string; username: string | null; password: string };
type LiveItem = Extract<VaultItem, { status: "ok" }>;
type Login = Extract<ItemPayload, { type: "login" }>;

/** Writes a submitted password as decided by planSave; one sync-and-retry on a revision conflict. */
export async function commitSave(
  store: SaveStore,
  pending: Pending,
  draft: { id: string; password: string } | null,
): Promise<SaveResult> {
  try {
    try {
      await writePlanned(store, pending, draft);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      await store.sync();
      await writePlanned(store, pending, draft);
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: saveError(error) };
  }
}

/** Creates the «Сгенерированный пароль · host» record before a generated password is filled. */
export async function createDraft(
  store: SaveStore,
  input: Pending,
): Promise<{ ok: true; id: string } | { ok: false; error: "save_failed" | "locked" }> {
  try {
    const snapshot = unlocked(store);
    const host = new URL(input.url).host;
    const item = await store.createItem(
      newLoginPayload({
        name: t("draft.name", { host }),
        pageUrl: input.url,
        username: input.username,
        password: input.password,
        match: snapshot.settings.defaultUriMatch,
      }),
      null,
    );
    return { ok: true, id: item.id };
  } catch (error) {
    const code = saveError(error);
    return { ok: false, error: code === "locked" ? "locked" : "save_failed" };
  }
}

/** The live, non-trashed items of an unlocked snapshot. */
export function liveItems(items: readonly VaultItem[]): LiveItem[] {
  return items.filter((i): i is LiveItem => i.status === "ok" && i.deletedAt === null);
}

function unlocked(store: SaveStore) {
  const snapshot = store.getSnapshot();
  if (snapshot.state !== "unlocked") throw new VaultLockedError();
  return snapshot;
}

/** Recomputed from the current snapshot each time, so a retry after sync sees the new revision. */
async function writePlanned(
  store: SaveStore,
  pending: Pending,
  draft: { id: string; password: string } | null,
): Promise<void> {
  const snapshot = unlocked(store);
  const items = liveItems(snapshot.items);
  const { url, username, password } = pending;
  const host = new URL(url).host;
  let plan = planSave({ pageUrl: url, username, password, items, draft });
  // a draft deleted elsewhere: save the password as if there had been no draft
  if (plan.kind === "draft" && !findLogin(items, plan.id)) {
    plan = planSave({ pageUrl: url, username, password, items, draft: null });
  }
  switch (plan.kind) {
    case "none":
      return;
    case "save":
      await store.createItem(
        newLoginPayload({
          name: host,
          pageUrl: url,
          username,
          password,
          match: snapshot.settings.defaultUriMatch,
        }),
        null,
      );
      return;
    case "update":
    case "draft": {
      const item = findLogin(items, plan.id);
      if (!item) throw new Error("save target is gone");
      const { payload } = item;
      const next: Login =
        plan.kind === "update"
          ? { ...payload, login: { ...payload.login, password } }
          : {
              ...payload,
              name: host,
              login: { ...payload.login, ...(username ? { username } : {}), password },
            };
      // the store moves the old password into passwordHistory
      await store.updateItem(item.id, next, item.folderId);
      return;
    }
  }
}

function findLogin(items: LiveItem[], id: string): (LiveItem & { payload: Login }) | null {
  const item = items.find((i) => i.id === id);
  return item?.payload.type === "login" ? (item as LiveItem & { payload: Login }) : null;
}

function saveError(error: unknown): "save_failed" | "conflict" | "locked" {
  if (error instanceof ConflictError) return "conflict";
  if (error instanceof VaultLockedError) return "locked";
  return "save_failed"; // NetworkError, ApiError, anything unexpected
}
