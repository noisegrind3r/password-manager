import { matchItems } from "./match";
import type { ItemPayload } from "./payload";

type Login = Extract<ItemPayload, { type: "login" }>;
export type SavePlan =
  | { kind: "none" }
  | { kind: "save" }
  | { kind: "update"; id: string }
  | { kind: "draft"; id: string };

const norm = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();

export function sameUsername(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = norm(a);
  return x !== "" && x === norm(b);
}

/** Scheme, host, port and path of the page; no query or fragment. Null for non-http(s). */
export function saveUri(pageUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(pageUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  return `${url.origin}${url.pathname}`;
}

export function newLoginPayload(input: {
  name: string;
  pageUrl: string;
  username: string | null;
  password: string;
  match: "domain" | "host";
}): Extract<ItemPayload, { type: "login" }> {
  const uri = saveUri(input.pageUrl);
  return {
    schemaVersion: 1,
    type: "login",
    name: input.name,
    favorite: false,
    login: {
      ...(input.username ? { username: input.username } : {}),
      password: input.password,
      uris: uri ? [{ uri, match: input.match }] : [],
    },
    passwordHistory: [],
  };
}

export function planSave(input: {
  pageUrl: string;
  username: string | null;
  password: string;
  items: { id: string; payload: ItemPayload }[];
  draft: { id: string; password: string } | null;
}): SavePlan {
  if (saveUri(input.pageUrl) === null) return { kind: "none" };
  if (input.draft && input.draft.password === input.password) {
    return { kind: "draft", id: input.draft.id };
  }
  const byId = new Map(input.items.map((i) => [i.id, i.payload]));
  const thisSite = matchItems(input.pageUrl, input.items)
    .thisSite.map((m) => ({ id: m.id, payload: byId.get(m.id) }))
    .filter((m): m is { id: string; payload: Login } => m.payload?.type === "login");

  if (norm(input.username) !== "") {
    const same = thisSite.filter((m) => sameUsername(m.payload.login.username, input.username));
    if (same.some((m) => m.payload.login.password === input.password)) return { kind: "none" };
    const first = same[0];
    return first ? { kind: "update", id: first.id } : { kind: "save" };
  }
  const only = thisSite.length === 1 ? thisSite[0] : undefined;
  if (only) {
    return only.payload.login.password === input.password
      ? { kind: "none" }
      : { kind: "update", id: only.id };
  }
  return { kind: "save" };
}
