# Stage 4a: Chrome Extension Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Manifest V3 Chrome extension that signs in with the master password (and TOTP or a recovery code as the second factor), keeps the vault unlocked across service-worker restarts, unlocks read-only from an encrypted cache when offline, and fills logins into the right frame on user action (popup button or `Ctrl+Shift+L`).

**Architecture:**
- **`@pm/vault`** gets pure URL matching, frame acceptance and hotkey decision functions.
- **`@pm/client` `VaultStore`** gets three opt-in options: an encrypted-record cache with an offline open path, `resumable()`/`resume()`, and `autoLock: false`. The web client passes none of them.
- **`apps/extension`** is a new Vite app with these parts:
  - a service worker that owns the `VaultStore` and answers typed, sender-checked messages;
  - a React popup and an options page;
  - an offscreen document that writes the clipboard and clears it after 30 s;
  - page functions injected only on user action through `chrome.scripting.executeScript`.

**Tech Stack:** TypeScript 7, pnpm 12, Vite 8, React 19.3.1, `@pm/ui`, Zod 4.6.7, libsodium via `@pm/crypto`, `tldts` (already in `@pm/vault`), Vitest 5.1.2 (Node and browser mode), Playwright 1.65.1, `@types/chrome`.

**Spec:** `docs/superpowers/specs/2026-11-29-extension-core-design.md`. The base spec is `docs/superpowers/specs/2026-11-27-password-manager-design.md`, section 8.

## Global Constraints

- **Plaintext storage.** Plaintext never goes to `chrome.storage.local` or `chrome.storage.session`; that covers decrypted items, passwords, TOTP secrets and the master password.
  - `local` holds `serverUrl`, the session token and the encrypted cache: account metadata, `SyncAccount`, revision, `ItemRecord[]` and `FolderRecord[]`.
  - `session` holds only the account keys as base64. Its access level is set explicitly with `chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" })`.
- **Permissions:**
  - `["storage", "idle", "alarms", "offscreen", "scripting"]` and `host_permissions: ["<all_urls>"]`;
  - no `clipboardRead`, no `tabs` and no declared `content_scripts` in 4a.
- **CSP of extension pages:** `script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`.
- **Command:** `fill-login`, with `suggested_key` `{ "default": "Ctrl+Shift+L", "mac": "MacCtrl+Shift+L" }`.
- **Messages:**
  - Every message to the service worker is validated with the Zod `Request` schema.
  - A message is accepted only when `sender.id === chrome.runtime.id` and `sender.url` starts with `chrome.runtime.getURL("")`. Everything else is answered with `{ ok: false, error: "forbidden" }`.
  - Results of `executeScript` are validated with Zod too.
- **Fill:**
  - Credentials are sent only to the single frame chosen by `frameAccepts`.
  - Before writing, the page function re-checks `location.origin`, and `location.pathname` for `exact`, plus field visibility.
  - No downgrade from an `https` URI to an `http` frame.
- **Clipboard:**
  - All copying goes through the offscreen document (`reason: CLIPBOARD`).
  - The clipboard is cleared unconditionally 30 s after the last copy; a new copy restarts the timer.
  - The document closes after clearing.
- **Second factor:** only `totp` and `recovery` in the extension. If the methods list holds neither, show the WebAuthn-only message from the strings table.
- **Device:** `{ name: "Chrome", type: "extension" }`.
- **Locking:**
  - The lock timeout is `settings.lockTimeoutMinutes`, applied with `chrome.idle.setDetectionInterval(max(15, minutes × 60))`.
  - An idle state of `idle` or `locked` locks the vault.
  - Syncing uses `chrome.alarms` `"sync"` with `periodInMinutes: 5`, only while unlocked.
- **UI:**
  - Every UI string goes through `t()`, with keys in `apps/extension/src/i18n/ru.ts`. Strings quoted in this plan are verbatim.
  - Lists use `<ul role="list">` with `// biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver`.
  - Modals are only `@pm/ui` `Dialog`/`ConfirmDialog`.
- **Logging and errors:** nothing logs or serializes records, passwords, codes, keys or the error objects that carry them. The user sees errors only through `errorMessage(code)`.
- **Dependencies:**
  - New dependencies go only into `apps/extension`, pinned with `--save-exact`, reusing the monorepo's versions: React, Vite, `@vitejs/plugin-react`, Tailwind, `@playwright/test`, Vitest browser packages, `tsx`.
  - The one new package is `@types/chrome` (dev).
  - Never bypass pnpm's release-age policy. If the newest version is refused, pin an older accepted one.
- **Before every commit:** `pnpm format && pnpm lint && pnpm typecheck`.
- **Ports.**
  - Web E2E keeps 18787 (API), 18788 (control) and 4173.
  - Extension E2E reuses the same API and control ports, plus 18789 (API proxy) and 18790 (fixture sites).
  - The two E2E suites run one after the other, never at the same time.

## Review Focus

1. **A page with a cross-origin `<iframe>` that contains a login form, where the record belongs to the top page.** Expected: nothing is written into the iframe. If the top page has no fields, the result is `origin_mismatch` or `no_fields`, and never a fill. Pinned in Task 5 (orchestration unit test) and Task 6 (E2E).
2. **The service worker is killed while the vault is unlocked, then the popup is opened.** Expected: the vault is still unlocked, with no password prompt, and the items are visible. Pinned in Task 2 (`resume` from a fresh store) and Task 7 (E2E with `ServiceWorker.stopAllWorkers`).
3. **The server becomes unreachable after a successful sign-in, and the vault is locked and then unlocked.** Expected: it unlocks from the cache with the offline banner shown, and fill still works. A wrong master password while offline still reports «Неверный мастер-пароль». Pinned in Task 2 and Task 7.
4. **A hostile page message, or a content-context caller, sends `{ type: "reveal" }` to the extension.** Expected: it is rejected with `forbidden` and no secret is returned. Pinned in Task 3 (`isTrustedSender` tests) and Task 4 (router test).
5. **`pgadmin-stage.site.com` and `pgadmin-prod.site.com` each have a record in `domain` mode.** Expected: `Ctrl+Shift+L` on each host fills that host's own record and does not open a chooser. Pinned in Task 1 (`matchItems` and `hotkeyChoice`).

---

## File Structure

| File | Responsibility |
|---|---|
| `packages/shared/vault/src/match.ts` | `matchItems`, `hotkeyChoice`, `frameAccepts`, `parseItemUri` |
| `packages/shared/client/src/vault-cache.ts` | `CachedVault`, `VaultCache` types, `memoryVaultCache()` |
| `packages/shared/client/src/vault-store.ts` | Cache mirror and offline open, `resumable`/`resume`, `autoLock`, `syncIntervalMs: 0` |
| `apps/extension/public/manifest.json` | MV3 manifest |
| `apps/extension/vite.config.ts` | Multi-entry build: background, popup, options, offscreen, page |
| `apps/extension/src/shared/messages.ts` | `Request` schema, response types, `ErrorCode`, `isTrustedSender` |
| `apps/extension/src/shared/send.ts` | `send(request)` for the popup and options page, with one retry |
| `apps/extension/src/i18n/{ru,t}.ts` | Strings |
| `apps/extension/src/background/storage.ts` | `chrome.storage` adapters: token mirror, cache mirror, session keys, server URL |
| `apps/extension/src/background/controller.ts` | `ExtensionController`: boot, sign-in, 2FA, unlock, lock, sign-out, state, items, settings |
| `apps/extension/src/background/router.ts` | Message validation, sender check, dispatch to the controller |
| `apps/extension/src/background/schedule.ts` | `chrome.idle` and `chrome.alarms` wiring |
| `apps/extension/src/background/fill.ts` | `fillItem`, `fillActiveTab`, frame selection |
| `apps/extension/src/background/clipboard.ts` | Offscreen document orchestration |
| `apps/extension/src/background/index.ts` | Listener registration and composition root |
| `apps/extension/src/page/fields.ts` | `findFields`, `isVisible`, `scout`, `insert` (run inside pages) |
| `apps/extension/src/page/entry.ts` | IIFE entry that sets `globalThis.__pmPage = { scout, insert }` |
| `apps/extension/src/offscreen/index.ts` | Clipboard write and clear |
| `apps/extension/src/popup/*` | Popup React app |
| `apps/extension/src/options/*` | Options page React app |
| `apps/extension/e2e/*` | Playwright harness, fixture sites, API proxy, specs |

---

### Task 1: `@pm/vault` — URL matching, frame acceptance, hotkey choice

**Files:**
- Create: `packages/shared/vault/src/match.ts`
- Modify: `packages/shared/vault/src/index.ts` (add `export * from "./match";`)
- Test: `packages/shared/vault/test/match.test.ts`

**Interfaces:**
- Consumes: `ItemPayload`, `UriMatch` from `./payload`; `getDomain`, `parse` from `tldts`.
- Produces:

```ts
export type Match = { id: string; name: string; favorite: boolean; uri: { uri: string; match: "domain" | "host" | "exact" } };
export type MatchResult = { thisSite: Match[]; sameDomain: Match[]; domain: string | null };
export function parseItemUri(uri: string): URL | null;
export function matchItems(pageUrl: string, items: { id: string; payload: ItemPayload }[]): MatchResult;
export type HotkeyChoice = { kind: "fill"; match: Match } | { kind: "choose" } | { kind: "none" };
export function hotkeyChoice(result: MatchResult): HotkeyChoice;
export function frameAccepts(frameOrigin: string, uri: Match["uri"]): boolean;
```

- [ ] **Step 1: Write the failing tests**

`packages/shared/vault/test/match.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { frameAccepts, hotkeyChoice, type ItemPayload, matchItems, parseItemUri } from "../src/index";

const login = (
  name: string,
  uris: { uri: string; match: "domain" | "host" | "exact" | "never" }[],
  favorite = false,
): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name,
  favorite,
  login: { username: "u", password: "p", uris },
  passwordHistory: [],
});
const items = (...entries: [string, ItemPayload][]) => entries.map(([id, payload]) => ({ id, payload }));
const ids = (list: { id: string }[]) => list.map((m) => m.id);

describe("parseItemUri", () => {
  test("adds https:// to scheme-less URIs and rejects garbage", () => {
    expect(parseItemUri("example.com/login")?.href).toBe("https://example.com/login");
    expect(parseItemUri("http://x.test")?.protocol).toBe("http:");
    expect(parseItemUri("")).toBeNull();
    expect(parseItemUri("http://")).toBeNull();
  });
});

describe("matchItems", () => {
  const vault = items(
    ["stage", login("pgAdmin stage", [{ uri: "https://pgadmin-stage.site.com", match: "domain" }])],
    ["prod", login("pgAdmin prod", [{ uri: "https://pgadmin-prod.site.com", match: "domain" }])],
  );

  test("each pgadmin host sees its own record first and the other under the domain", () => {
    const stage = matchItems("https://pgadmin-stage.site.com/login", vault);
    expect(ids(stage.thisSite)).toEqual(["stage"]);
    expect(ids(stage.sameDomain)).toEqual(["prod"]);
    expect(stage.domain).toBe("site.com");
    const prod = matchItems("https://pgadmin-prod.site.com/", vault);
    expect(ids(prod.thisSite)).toEqual(["prod"]);
    expect(ids(prod.sameDomain)).toEqual(["stage"]);
  });

  test("host mode needs the same host and, when given, the same port", () => {
    const v = items(
      ["h", login("H", [{ uri: "https://a.example.com", match: "host" }])],
      ["p", login("P", [{ uri: "http://localhost:3000", match: "host" }])],
    );
    expect(ids(matchItems("https://a.example.com/x", v).thisSite)).toEqual(["h"]);
    expect(ids(matchItems("https://b.example.com/x", v).thisSite)).toEqual([]);
    expect(ids(matchItems("https://b.example.com/x", v).sameDomain)).toEqual([]);
    expect(ids(matchItems("http://localhost:3000/", v).thisSite)).toEqual(["p"]);
    expect(ids(matchItems("http://localhost:4000/", v).thisSite)).toEqual([]);
  });

  test("exact mode compares origin and path, ignoring query and fragment", () => {
    const v = items(["e", login("E", [{ uri: "https://x.test/login?a=1", match: "exact" }])]);
    expect(ids(matchItems("https://x.test/login?b=2#f", v).thisSite)).toEqual(["e"]);
    expect(ids(matchItems("https://x.test/other", v).thisSite)).toEqual([]);
  });

  test("never mode, notes, IPs and non-http pages", () => {
    const v = items(
      ["n", login("N", [{ uri: "https://x.test", match: "never" }])],
      ["ip", login("IP", [{ uri: "http://192.168.1.10:8080", match: "domain" }])],
      ["note", { schemaVersion: 1, type: "note", name: "Note", favorite: false }],
    );
    expect(ids(matchItems("https://x.test/", v).thisSite)).toEqual([]);
    expect(ids(matchItems("http://192.168.1.10:8080/", v).thisSite)).toEqual(["ip"]);
    expect(matchItems("chrome://settings", v)).toEqual({ thisSite: [], sameDomain: [], domain: null });
    expect(matchItems("file:///C:/a.html", v).thisSite).toEqual([]);
  });

  test("a record with several URIs takes its best group and remembers that URI", () => {
    const v = items([
      "multi",
      login("Multi", [
        { uri: "https://other.site.com", match: "domain" },
        { uri: "https://www.site.com", match: "host" },
      ]),
    ]);
    const r = matchItems("https://www.site.com/", v);
    expect(ids(r.thisSite)).toEqual(["multi"]);
    expect(r.thisSite[0]?.uri).toEqual({ uri: "https://www.site.com", match: "host" });
    expect(r.sameDomain).toEqual([]);
  });

  test("favorites first, then by name in Russian collation", () => {
    const v = items(
      ["b", login("Банк", [{ uri: "https://x.test", match: "domain" }])],
      ["a", login("Альфа", [{ uri: "https://x.test", match: "domain" }])],
      ["z", login("Яндекс", [{ uri: "https://x.test", match: "domain" }], true)],
    );
    expect(ids(matchItems("https://x.test/", v).thisSite)).toEqual(["z", "a", "b"]);
  });
});

describe("hotkeyChoice", () => {
  const m = (id: string) => ({ id, name: id, favorite: false, uri: { uri: "https://x.test", match: "domain" as const } });
  test("fills only when the first non-empty group has exactly one record", () => {
    expect(hotkeyChoice({ thisSite: [m("a")], sameDomain: [m("b"), m("c")], domain: "x.test" })).toEqual({ kind: "fill", match: m("a") });
    expect(hotkeyChoice({ thisSite: [], sameDomain: [m("b")], domain: "x.test" })).toEqual({ kind: "fill", match: m("b") });
    expect(hotkeyChoice({ thisSite: [m("a"), m("b")], sameDomain: [], domain: "x.test" })).toEqual({ kind: "choose" });
    expect(hotkeyChoice({ thisSite: [], sameDomain: [], domain: null })).toEqual({ kind: "none" });
  });
});

describe("frameAccepts", () => {
  test("checks the origin by the URI's mode and refuses an https→http downgrade", () => {
    expect(frameAccepts("https://login.site.com", { uri: "https://www.site.com", match: "domain" })).toBe(true);
    expect(frameAccepts("https://evil.com", { uri: "https://www.site.com", match: "domain" })).toBe(false);
    expect(frameAccepts("http://www.site.com", { uri: "https://www.site.com", match: "domain" })).toBe(false);
    expect(frameAccepts("https://www.site.com", { uri: "http://www.site.com", match: "domain" })).toBe(true);
    expect(frameAccepts("https://a.site.com", { uri: "https://b.site.com", match: "host" })).toBe(false);
    expect(frameAccepts("http://localhost:3000", { uri: "http://localhost:3000/x", match: "host" })).toBe(true);
    expect(frameAccepts("http://localhost:4000", { uri: "http://localhost:3000/x", match: "host" })).toBe(false);
    expect(frameAccepts("https://x.test", { uri: "https://x.test/login", match: "exact" })).toBe(true);
    expect(frameAccepts("null", { uri: "https://x.test", match: "domain" })).toBe(false);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @pm/vault exec vitest run test/match.test.ts`

Expected: FAIL. `matchItems` is not exported.

- [ ] **Step 3: Implement**

`packages/shared/vault/src/match.ts`:

```ts
import { getDomain, parse } from "tldts";
import type { ItemPayload } from "./payload";

type MatchMode = "domain" | "host" | "exact";
export type Match = { id: string; name: string; favorite: boolean; uri: { uri: string; match: MatchMode } };
export type MatchResult = { thisSite: Match[]; sameDomain: Match[]; domain: string | null };
export type HotkeyChoice = { kind: "fill"; match: Match } | { kind: "choose" } | { kind: "none" };

/** A record URI as a URL; scheme-less values (common after a LastPass import) get https://. */
export function parseItemUri(uri: string): URL | null {
  const trimmed = uri.trim();
  if (trimmed === "") return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") return null;
    return url;
  } catch {
    return null;
  }
}

/** eTLD+1; for IP addresses and single-label hosts (localhost) the host itself. */
function siteOf(url: URL): string {
  const parsed = parse(url.hostname);
  if (parsed.isIp) return url.hostname;
  return getDomain(url.hostname) ?? url.hostname;
}

function sameHostAndPort(page: URL, target: URL): boolean {
  if (page.hostname !== target.hostname) return false;
  return target.port === "" || page.port === target.port;
}

/** null when the URI does not match; otherwise whether it belongs in "this site". */
function groupFor(page: URL, mode: MatchMode, target: URL): "thisSite" | "sameDomain" | null {
  if (mode === "exact") {
    return page.origin === target.origin && page.pathname === target.pathname ? "thisSite" : null;
  }
  if (mode === "host") return sameHostAndPort(page, target) ? "thisSite" : null;
  if (siteOf(page) !== siteOf(target)) return null;
  return page.hostname === target.hostname ? "thisSite" : "sameDomain";
}

const byFavoriteThenName = (a: Match, b: Match) =>
  Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, "ru");

export function matchItems(pageUrl: string, items: { id: string; payload: ItemPayload }[]): MatchResult {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return { thisSite: [], sameDomain: [], domain: null };
  }
  if (page.protocol !== "http:" && page.protocol !== "https:") {
    return { thisSite: [], sameDomain: [], domain: null };
  }
  const thisSite: Match[] = [];
  const sameDomain: Match[] = [];
  for (const { id, payload } of items) {
    if (payload.type !== "login") continue;
    let best: { group: "thisSite" | "sameDomain"; uri: Match["uri"] } | null = null;
    for (const entry of payload.login.uris) {
      if (entry.match === "never") continue;
      const target = parseItemUri(entry.uri);
      if (!target) continue;
      const group = groupFor(page, entry.match, target);
      if (group === "thisSite") {
        best = { group, uri: { uri: entry.uri, match: entry.match } };
        break;
      }
      if (group === "sameDomain" && !best) best = { group, uri: { uri: entry.uri, match: entry.match } };
    }
    if (!best) continue;
    const match = { id, name: payload.name, favorite: payload.favorite, uri: best.uri };
    (best.group === "thisSite" ? thisSite : sameDomain).push(match);
  }
  thisSite.sort(byFavoriteThenName);
  sameDomain.sort(byFavoriteThenName);
  return { thisSite, sameDomain, domain: siteOf(page) };
}

export function hotkeyChoice(result: MatchResult): HotkeyChoice {
  const first = result.thisSite.length > 0 ? result.thisSite : result.sameDomain;
  if (first.length === 0) return { kind: "none" };
  const only = first[0];
  return first.length === 1 && only ? { kind: "fill", match: only } : { kind: "choose" };
}

/** May credentials for `uri` be written into a frame whose origin is `frameOrigin`? */
export function frameAccepts(frameOrigin: string, uri: Match["uri"]): boolean {
  let frame: URL;
  try {
    frame = new URL(frameOrigin);
  } catch {
    return false;
  }
  if (frame.protocol !== "http:" && frame.protocol !== "https:") return false;
  const target = parseItemUri(uri.uri);
  if (!target) return false;
  if (target.protocol === "https:" && frame.protocol !== "https:") return false;
  if (uri.match === "exact") return frame.origin === target.origin;
  if (uri.match === "host") return sameHostAndPort(frame, target);
  return siteOf(frame) === siteOf(target);
}
```

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter @pm/vault exec vitest run test/match.test.ts`

Expected: PASS.

**Two checks to make here:**
- `new URL("http://")` throws, so `parseItemUri("http://")` returns `null`. Confirm this.
- `frameAccepts("null", …)` returns `false`; the string `"null"` is what sandboxed frames report as their origin.

If `tldts.parse` needs the full URL rather than a bare hostname to detect IPs, pass `url.href` and keep the tests unchanged.

- [ ] **Step 5: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/vault/src/match.ts packages/shared/vault/src/index.ts packages/shared/vault/test/match.test.ts
git commit -m "feat(vault): URL matching, frame acceptance and hotkey choice for autofill"
```

---

### Task 2: `@pm/client` — encrypted cache, offline open, resume, opt-out timers

**Files:**
- Create: `packages/shared/client/src/vault-cache.ts`
- Modify: `packages/shared/client/src/index.ts` (add `export * from "./vault-cache";`)
- Modify: `packages/shared/client/src/vault-store.ts`
- Test: `packages/shared/client/test/vault-store-cache.test.ts`

**Interfaces:**
- Consumes:
  - `SyncAccount`, `ItemRecord`, `FolderRecord`, `Role`, `SyncResponse` from `@pm/api`;
  - `AccountKeys`, `toBase64` from `@pm/crypto`.
- Produces:

```ts
export type CachedVault = {
  userId: string;
  email: string;
  role: Role;
  account: SyncAccount;          // wrapped keys, KDF salt/params, settings — all ciphertext or public
  revision: number;
  items: ItemRecord[];           // encrypted, exactly as the server returns them
  folders: FolderRecord[];
};
export type VaultCache = { load(): CachedVault | null; save(vault: CachedVault): void; clear(): void };
export function memoryVaultCache(initial?: CachedVault | null): VaultCache;
// VaultStoreOptions gains: cache?: VaultCache; autoLock?: boolean (default true)
// syncIntervalMs: 0 disables the periodic sync timer
// VaultStore gains:
resumable(): AccountKeys | null;               // copies of the live keys, or null unless unlocked
resume(keys: AccountKeys): Promise<void>;      // locked → unlocked from the cache, no password
```

**What changes inside `VaultStore`:**

1. **The `Session` type gets a ciphertext mirror:** `records: { items: Map<string, ItemRecord>; folders: Map<string, FolderRecord> } | null`.
   - It is `null` when no cache is configured.
   - When a cache is configured, it is filled from the sync response in `#open` and kept current in every place `session.items` or `session.folders` change from server records:
     - `#runSync`: on `full`, replace both maps; otherwise merge by id;
     - `#applyItem`;
     - `#applyFolder`;
     - `importEntries`, from the batch response records;
     - `purgeItem`: delete the record.
   - After each such change, `#saveCache(session)` calls `cache.save({...})` with `revision: session.revision`.
   - `#markFolderDeleted` is a local-only optimistic change. It does not touch the mirror; the next sync corrects it.
2. **Open paths.**
   - `#open` stays the online path.
   - **New:** when `account()` or `sync()` fails with `NetworkError` or an `ApiError` with `status >= 500`, and `source` is a password deriver (a function), and `cache.load()` returns a vault, open from the cache:
     - `encKey = source(cached.account)`;
     - `keys = unlockAccount(encKey, cached.account)`; a `CryptoError` becomes `WrongPasswordError`;
     - set `online: false`;
     - build items and folders from the cached records;
     - publish.
   - A ready `encKey` source (sign-in) never takes the offline path.
   - The token-match and generation checks stay as they are.
3. **`resume(keys)`:**
   - Allowed only from `locked` (otherwise throw `NotLockedError`).
   - Requires `cache.load()` to be non-null and `cached.account.publicKey === toBase64(keys.publicKey)`; otherwise throw `VaultLockedError` and change nothing.
   - Copies the keys, so the caller's arrays stay its own.
   - Builds the session from the cache with `online: false`, publishes, then runs `void this.#sync().catch(() => {})`.
   - Uses the token from `TokenStore`. If there is no token, throw `VaultLockedError`.
4. **`resumable()`:** returns `{ userKey: copy, publicKey: copy, privateKey: copy }` when a session exists; otherwise `null`.
5. **`autoLock: false`:**
   - `#armLockTimer` returns early and `#deadlinePassed` returns `false`.
   - `touch()`/`onFocus()` therefore never lock.
6. **`syncIntervalMs === 0`:** no `setInterval` is created in `#open`, in the offline open, or in `resume`.
7. **Cache clearing:** `#handleSignedOut()` and `signOut()` call `cache?.clear()`. `lock()` does not.

Put the session construction from records in one private helper, `#adopt(account meta, SyncAccount, revision, items, folders, keys, token, online)`. All three open paths (online, offline and resume) use it, so the timer, mirror and publish logic exist once.

- [ ] **Step 1: Write the failing tests**

`packages/shared/client/test/vault-store-cache.test.ts`. It reuses `useServer`, `signedInClient`, `makeClient`, `loginPayload`, `PASSWORD` and `DEVICE` from `./helpers`:

```ts
import { describe, expect, test } from "vitest";
import { memoryTokenStore, memoryVaultCache, NetworkError, VaultLockedError, WrongPasswordError } from "../src/index";
import { loginPayload, makeClient, signedInClient, useServer } from "./helpers";

const env = useServer();
type Store = import("../src/index").VaultStore;
const unlocked = (store: Store) => {
  const snap = store.getSnapshot();
  if (snap.state !== "unlocked") throw new Error(`expected unlocked, got ${snap.state}`);
  return snap;
};
/** Every request fails with a network error while `down.value` is true. */
const switchableFetch = (down: { value: boolean }): typeof fetch => async (input, init) => {
  if (down.value) throw new TypeError("connection refused");
  return fetch(input, init);
};

describe("encrypted cache", () => {
  test("holds ciphertext only and follows syncs; cleared on sign-out", async () => {
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache });
    await a.store.createItem(loginPayload("Cached", "cache-secret-1"));
    const saved = cache.load();
    expect(saved?.items).toHaveLength(1);
    expect(JSON.stringify(saved)).not.toContain("cache-secret-1");
    expect(JSON.stringify(saved)).not.toContain("Cached");
    await a.store.signOut();
    expect(cache.load()).toBeNull();
  });

  test("unlocks from the cache when the server is unreachable; a wrong password still fails", async () => {
    const down = { value: false };
    const cache = memoryVaultCache();
    const a = await signedInClient(env, { cache, fetch: switchableFetch(down) });
    await a.store.createItem(loginPayload("Offline item"));
    a.store.lock();
    down.value = true;
    await expect(a.store.unlock("wrong password")).rejects.toBeInstanceOf(WrongPasswordError);
    await a.store.unlock(a.password);
    const snap = unlocked(a.store);
    expect(snap.online).toBe(false);
    expect(snap.items.map((i) => (i.status === "ok" ? i.payload.name : null))).toEqual(["Offline item"]);
  });

  test("without a cache, an unreachable server still fails the unlock", async () => {
    const down = { value: false };
    const a = await signedInClient(env, { fetch: switchableFetch(down) });
    a.store.lock();
    down.value = true;
    await expect(a.store.unlock(a.password)).rejects.toBeInstanceOf(NetworkError);
  });
});

describe("resume", () => {
  test("a fresh store resumes unlocked from the keys and the cache, as after a worker restart", async () => {
    const cache = memoryVaultCache();
    const tokens = memoryTokenStore();
    const a = await signedInClient(env, { cache, tokens });
    await a.store.createItem(loginPayload("Survives restart"));
    const keys = a.store.resumable();
    expect(keys).not.toBeNull();
    const restarted = makeClient(env, { cache, tokens });
    expect(restarted.store.getSnapshot().state).toBe("locked");
    if (!keys) throw new Error("no keys");
    await restarted.store.resume(keys);
    const snap = unlocked(restarted.store);
    expect(snap.items).toHaveLength(1);
  });

  test("refuses keys of another account and gives nothing after lock", async () => {
    const cacheA = memoryVaultCache();
    const a = await signedInClient(env, { cache: cacheA });
    const b = await signedInClient(env);
    const bKeys = b.store.resumable();
    if (!bKeys) throw new Error("no keys");
    a.store.lock();
    await expect(a.store.resume(bKeys)).rejects.toBeInstanceOf(VaultLockedError);
    expect(a.store.getSnapshot().state).toBe("locked");
    expect(a.store.resumable()).toBeNull();
  });
});

describe("timers", () => {
  test("autoLock: false never locks on inactivity", async () => {
    const a = await signedInClient(env, { autoLock: false });
    a.clock.advance(24 * 60 * 60_000);
    a.store.touch();
    expect(a.store.getSnapshot().state).toBe("unlocked");
  });
});
```

Extend `makeClient` and `signedInClient` in `test/helpers.ts` so they accept and forward `cache?: VaultCache` and `autoLock?: boolean` to `new VaultStore({...})`.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @pm/client exec vitest run test/vault-store-cache.test.ts`

Expected: FAIL. `memoryVaultCache` is not exported.

- [ ] **Step 3: Implement `vault-cache.ts`**

```ts
import type { FolderRecord, ItemRecord, Role, SyncAccount } from "@pm/api";

export type CachedVault = {
  userId: string;
  email: string;
  role: Role;
  account: SyncAccount;
  revision: number;
  items: ItemRecord[];
  folders: FolderRecord[];
};

/** Persists encrypted sync state; synchronous so VaultStore stays simple (owners mirror to disk). */
export type VaultCache = {
  load(): CachedVault | null;
  save(vault: CachedVault): void;
  clear(): void;
};

export function memoryVaultCache(initial: CachedVault | null = null): VaultCache {
  let value = initial;
  return {
    load: () => value,
    save: (vault) => {
      value = vault;
    },
    clear: () => {
      value = null;
    },
  };
}
```

- [ ] **Step 4: Implement the `VaultStore` changes** listed under "What changes inside `VaultStore`". Follow these four rules:
- Keep every existing generation and token check as it is.
- In `#open`, the cache branch replaces only the network-failure handling. `session_expired` still signs out.
- `#saveCache` builds the `CachedVault` from `session.userId`, `session.email`, `session.role`, the latest `SyncAccount` (store it on the session as `account`), `session.revision` and the mirror maps.
- Run the whole existing client suite. The web client passes no cache, so every existing test must still pass unchanged.

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter @pm/client exec vitest run`

Expected: PASS, including every existing test.

- [ ] **Step 6: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/client
git commit -m "feat(client): encrypted vault cache, offline unlock, resume and opt-out timers"
```

---

### Task 3: Extension scaffold — build, manifest, messages, storage adapters

**Files:**
- Create: `apps/extension/package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `public/manifest.json`, `public/icons/icon-{16,32,48,128}.png`, `popup.html`, `options.html`, `offscreen.html`
- Create: `apps/extension/src/shared/messages.ts`, `src/i18n/ru.ts`, `src/i18n/t.ts`, `src/background/storage.ts`
- Create: `apps/extension/src/background/index.ts` (placeholder that only calls `setAccessLevel`; Task 4 fills it)
- Create placeholder entries: `src/popup/main.tsx`, `src/options/main.tsx`, `src/offscreen/index.ts`, `src/page/entry.ts` (each renders or does nothing yet)
- Test: `apps/extension/test/messages.test.ts`, `apps/extension/test/storage.test.ts`, `apps/extension/test/fake-chrome.ts`

**Interfaces:**
- Produces:

```ts
// messages.ts
export const Request: z.ZodType<Request>;            // discriminated union below
export type Request = z.infer<typeof Request>;
export type ErrorCode =
  | "forbidden" | "network" | "server_unreachable" | "invalid_server" | "wrong_password"
  | "invalid_two_factor" | "two_factor_setup_required" | "account_disabled" | "rate_limited"
  | "session_expired" | "locked" | "no_fields" | "origin_mismatch" | "not_fillable"
  | "not_found" | "unknown";
export type Failure = { ok: false; error: ErrorCode };
export function isTrustedSender(sender: { id?: string; url?: string }, extensionId: string, extensionOrigin: string): boolean;
// storage.ts
export type StoredKeys = { userKey: string; publicKey: string; privateKey: string }; // base64
export type ExtensionStorage = {
  tokens: TokenStore;                 // sync mirror of local "token"
  cache: VaultCache;                  // sync mirror of local "cache"
  serverUrl(): string | null;
  setServerUrl(url: string | null): Promise<void>;
  loadKeys(): Promise<StoredKeys | null>;
  saveKeys(keys: StoredKeys): Promise<void>;
  clearKeys(): Promise<void>;
  clearAccount(): Promise<void>;      // removes token and cache, keeps serverUrl
};
export async function openStorage(area: { local: StorageArea; session: StorageArea }): Promise<ExtensionStorage>;
```

The `Request` union (exact field names):

```ts
const id = z.string().min(1).max(100);
export const Request = z.discriminatedUnion("type", [
  z.object({ type: z.literal("getState"), tabId: z.number().int().nonnegative().optional() }),
  z.object({ type: z.literal("signIn"), email: z.string().min(1).max(320), password: z.string().min(1).max(1024) }),
  z.object({ type: z.literal("twoFactor"), method: z.enum(["totp", "recovery"]), code: z.string().min(1).max(64) }),
  z.object({ type: z.literal("cancelSignIn") }),
  z.object({ type: z.literal("unlock"), password: z.string().min(1).max(1024) }),
  z.object({ type: z.literal("lock") }),
  z.object({ type: z.literal("signOut") }),
  z.object({ type: z.literal("getItem"), id }),
  z.object({ type: z.literal("reveal"), id }),
  z.object({ type: z.literal("totpCode"), id }),
  z.object({ type: z.literal("copyField"), id, field: z.enum(["username", "password", "totp"]) }),
  z.object({ type: z.literal("copyText"), text: z.string().min(1).max(10_000) }),
  z.object({ type: z.literal("fill"), id, tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal("getSettings") }),
  z.object({ type: z.literal("setServer"), url: z.string().min(1).max(2000) }),
  z.object({ type: z.literal("offscreenDone") }),
]);
```

`isTrustedSender` returns `sender.id === extensionId && typeof sender.url === "string" && sender.url.startsWith(extensionOrigin)`. `tab` is deliberately not checked, because E2E opens `popup.html` in a tab. Content scripts carry the page URL and are rejected.

**`storage.ts` contract:**
- `openStorage` reads `local` keys `serverUrl`, `token` and `cache` once and keeps them in memory.
- `tokens.set(t)` updates memory synchronously and calls `local.set({ token })`, or `local.remove("token")` for `null`. The same holds for `cache.save` and `cache.clear` with the key `cache`.
- Writes are chained on one promise, so they reach disk in call order.
- Keys live under `session` key `keys`.
- `openStorage` calls `area.session.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" })` before reading.

**Build:**
- `vite.config.ts` uses the `@vitejs/plugin-react` and `@tailwindcss/vite` plugins and `build.rollupOptions.input` with `popup: "popup.html"`, `options: "options.html"`, `offscreen: "offscreen.html"`, `background: "src/background/index.ts"`.
- Output settings: `entryFileNames: (c) => (c.name === "background" ? "background.js" : "assets/[name]-[hash].js")`, `build.target: "chrome120"`, `outDir: "dist"`, `emptyOutDir: true`.
- The page script is built as a separate IIFE by a second config, `vite.page.config.ts`: `build.lib` with `entry: "src/page/entry.ts"`, `formats: ["iife"]`, `name: "pmPage"`, `fileName: () => "page.js"`, `outDir: "dist"` and `emptyOutDir: false`.
- `package.json` scripts:

```json
{
  "build": "vite build && vite build -c vite.page.config.ts",
  "test": "vitest run",
  "test:e2e": "playwright test",
  "typecheck": "tsc -p ."
}
```

`public/manifest.json`:

```json
{
  "manifest_version": 3,
  "name": "Password Manager",
  "version": "0.1.0",
  "description": "Self-hosted zero-knowledge password manager",
  "minimum_chrome_version": "120",
  "permissions": ["storage", "idle", "alarms", "offscreen", "scripting"],
  "host_permissions": ["<all_urls>"],
  "background": { "service_worker": "background.js", "type": "module" },
  "action": { "default_popup": "popup.html", "default_icon": { "16": "icons/icon-16.png", "32": "icons/icon-32.png" } },
  "options_page": "options.html",
  "icons": { "16": "icons/icon-16.png", "32": "icons/icon-32.png", "48": "icons/icon-48.png", "128": "icons/icon-128.png" },
  "commands": {
    "fill-login": {
      "suggested_key": { "default": "Ctrl+Shift+L", "mac": "MacCtrl+Shift+L" },
      "description": "Заполнить логин на этой странице"
    }
  },
  "content_security_policy": { "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" }
}
```

Generate the icons with a small Node script that writes solid-colour PNGs: one colour, the sizes above. Commit only the PNGs, not the script.

`src/i18n/t.ts` is a copy of `apps/web/src/i18n/t.ts`. In this task `ru.ts` starts with `{ "app.name": "Менеджер паролей" }`; later tasks add their keys.

`test/fake-chrome.ts` exports `fakeStorageArea()`, an in-memory object with `get(keys?)`, `set(obj)`, `remove(keys)` and `setAccessLevel(opts)` that records its calls. Tasks 4 and 5 reuse it.

- [ ] **Step 1: Create the package and configs.**
  - Add the dependencies with `pnpm --filter @pm/extension add --save-exact ...`, reusing the versions `apps/web/package.json` and `packages/shared/ui/package.json` pin:
    - runtime: `@pm/api`, `@pm/client`, `@pm/crypto`, `@pm/ui`, `@pm/vault` (`workspace:*`), `react`, `react-dom`, `zod`;
    - dev: `@pm/server`, `@types/react`, `@types/react-dom`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `tailwindcss`, `vite`, `tsx`, `@playwright/test`, `@vitest/browser`, `@vitest/browser-playwright`, `playwright`, `@types/chrome`.
  - `tsconfig.json` extends `../../tsconfig.base.json`, with `lib: ["ES2023", "DOM", "DOM.Iterable"]`, `jsx: "react-jsx"`, `types: ["vite/client", "chrome"]` and `include: ["src", "test", "e2e", "*.ts"]`.

- [ ] **Step 2: Write the failing tests**

`apps/extension/test/messages.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { isTrustedSender, Request } from "../src/shared/messages";

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const ORIGIN = `chrome-extension://${EXT_ID}/`;

describe("isTrustedSender", () => {
  test("accepts the extension's own pages, also when opened in a tab", () => {
    expect(isTrustedSender({ id: EXT_ID, url: `${ORIGIN}popup.html` }, EXT_ID, ORIGIN)).toBe(true);
    expect(isTrustedSender({ id: EXT_ID, url: `${ORIGIN}popup.html?tab=3` }, EXT_ID, ORIGIN)).toBe(true);
  });
  test("rejects content contexts, other extensions and missing urls", () => {
    expect(isTrustedSender({ id: EXT_ID, url: "https://evil.example/" }, EXT_ID, ORIGIN)).toBe(false);
    expect(isTrustedSender({ id: "other", url: `${ORIGIN}popup.html` }, EXT_ID, ORIGIN)).toBe(false);
    expect(isTrustedSender({ id: EXT_ID }, EXT_ID, ORIGIN)).toBe(false);
    expect(isTrustedSender({ id: EXT_ID, url: `chrome-extension://${EXT_ID}x/popup.html` }, EXT_ID, ORIGIN)).toBe(false);
  });
});

describe("Request", () => {
  test("accepts known messages and rejects unknown or malformed ones", () => {
    expect(Request.safeParse({ type: "fill", id: "a", tabId: 3 }).success).toBe(true);
    expect(Request.safeParse({ type: "fill", id: "a" }).success).toBe(false);
    expect(Request.safeParse({ type: "twoFactor", method: "webauthn", code: "1" }).success).toBe(false);
    expect(Request.safeParse({ type: "dump" }).success).toBe(false);
    expect(Request.safeParse("reveal").success).toBe(false);
  });
});
```

`apps/extension/test/storage.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { openStorage } from "../src/background/storage";
import { fakeStorageArea } from "./fake-chrome";

describe("openStorage", () => {
  test("restricts session storage to trusted contexts and mirrors local values", async () => {
    const local = fakeStorageArea({ serverUrl: "https://pm.example", token: "t1" });
    const session = fakeStorageArea();
    const storage = await openStorage({ local, session });
    expect(session.accessLevelCalls).toEqual([{ accessLevel: "TRUSTED_CONTEXTS" }]);
    expect(storage.serverUrl()).toBe("https://pm.example");
    expect(storage.tokens.get()).toBe("t1");
    storage.tokens.set("t2");
    expect(storage.tokens.get()).toBe("t2");
    await storage.flush();
    expect(local.data.token).toBe("t2");
  });

  test("keys live in session storage only; clearAccount keeps the server", async () => {
    const local = fakeStorageArea({ serverUrl: "https://pm.example", token: "t1" });
    const session = fakeStorageArea();
    const storage = await openStorage({ local, session });
    await storage.saveKeys({ userKey: "u", publicKey: "p", privateKey: "k" });
    expect(session.data.keys).toEqual({ userKey: "u", publicKey: "p", privateKey: "k" });
    expect(local.data.keys).toBeUndefined();
    await storage.clearKeys();
    expect(await storage.loadKeys()).toBeNull();
    await storage.clearAccount();
    expect(local.data).toEqual({ serverUrl: "https://pm.example" });
  });
});
```

Also add `flush(): Promise<void>` to `ExtensionStorage`. It resolves once all queued writes are done, and both tests and the controller use it.

- [ ] **Step 3: Run them to verify they fail**

Run: `pnpm --filter @pm/extension exec vitest run`

Expected: FAIL, because the modules do not exist.

- [ ] **Step 4: Implement `messages.ts`, `storage.ts`, `fake-chrome.ts`, the i18n files, the placeholder entries, the manifest and the icons.**

`vitest.config.ts` for this task: `test: { include: ["test/**/*.test.ts"], environment: "node" }`. Task 4 extends it with a server project, and Task 5 adds a browser project.

- [ ] **Step 5: Run the tests and the build**

Run: `pnpm --filter @pm/extension exec vitest run` and `pnpm --filter @pm/extension build`.

Expected: the tests pass, and `dist/` contains `manifest.json`, `background.js`, `page.js`, `popup.html`, `options.html`, `offscreen.html` and `icons/`.

- [ ] **Step 6: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/extension pnpm-lock.yaml
git commit -m "feat(extension): scaffold MV3 build, typed messages and chrome.storage adapters"
```

---

### Task 4: Service worker — session controller, router, locking

**Files:**
- Create: `apps/extension/src/background/controller.ts`, `router.ts`, `schedule.ts`, `errors.ts`
- Modify: `apps/extension/src/background/index.ts`
- Modify: `apps/extension/vitest.config.ts` (a `server` project for `test/server/**/*.test.ts` with `globalSetup` and `setupFiles` like `packages/shared/client`, `fileParallelism: false`)
- Create: `apps/extension/test/server/global-setup.ts`, `test/server/setup.ts` (copies of the client ones: database for `@pm/server/testing`, `initCrypto`)
- Test: `apps/extension/test/server/controller.test.ts`, `apps/extension/test/router.test.ts`

**Interfaces:**
- Consumes: `openStorage`, `ExtensionStorage`, `Request`, `ErrorCode`, `isTrustedSender` (Task 3); `VaultStore`, `AuthService`, `createApiClient`, `memoryVaultCache` (Task 2); `matchItems` (Task 1); `totpNow`, `parseTotpSecret` from `@pm/vault`.
- Produces:

```ts
export type ListItem = { id: string; type: "login" | "note"; name: string; username: string | null; favorite: boolean; uris: string[]; hasPassword: boolean; hasTotp: boolean };
export type ItemDetail = ListItem & { notes: string | null };
export type PopupState =
  | { view: "setup" }
  | { view: "signed-out"; serverUrl: string }
  | { view: "two-factor"; methods: ("totp" | "recovery")[]; webauthnOnly: boolean }
  | { view: "locked"; email: string | null }
  | { view: "unlocked"; email: string; online: boolean; serverUrl: string; items: ListItem[];
      matches: { thisSite: string[]; sameDomain: string[]; domain: string | null }; fillable: boolean; tabId: number | null };
export type ControllerPorts = {
  fetch: typeof fetch;
  now: () => number;
  activeTab(tabId?: number): Promise<{ id: number; url: string } | null>;
  copy(text: string): Promise<void>;                       // Task 5 wires the offscreen clipboard
  fill(itemId: string, tabId: number): Promise<FillOutcome>; // Task 5
  onUnlockedChange(unlocked: boolean, lockTimeoutMinutes: number | null): void; // schedule.ts
  openTab(url: string): Promise<void>;
};
export type FillOutcome = { ok: true; filled: ("username" | "password")[]; totpCopied: boolean } | { ok: false; error: ErrorCode };
export class ExtensionController {
  static async create(storage: ExtensionStorage, ports: ControllerPorts): Promise<ExtensionController>; // boots and resumes
  handle(request: Request): Promise<unknown>;   // typed per request below
  lock(): Promise<void>;
  sync(): Promise<void>;
  /** For fill.ts: the decrypted login fields of one item, or null. */
  credentials(id: string): { username: string | null; password: string | null; totp: string | null; uris: { uri: string; match: string }[] } | null;
  items(): { id: string; payload: ItemPayload }[];
  readonly store: VaultStore | null;
}
export async function route(message: unknown, sender: chrome.runtime.MessageSender, controller: ExtensionController): Promise<unknown>;
```

**Controller behaviour (one `VaultStore` per server URL):**
- **Creating the store.** `create()` reads `storage.serverUrl()`. If it is `null`, the state is `setup`. Otherwise it builds a store with:
  - `createApiClient({ baseUrl: `${serverUrl}/api/v1`, tokenStore: storage.tokens, fetch: ports.fetch })`;
  - `new VaultStore({ api, auth, tokens: storage.tokens, cache: storage.cache, autoLock: false, syncIntervalMs: 0 })`.
- **Resuming after a restart.** If `storage.loadKeys()` returns keys and the store is `locked`, call `store.resume(decoded keys)`. If that fails, clear the keys and stay `locked`.
- **Mirroring keys.** The controller subscribes to `store.subscribe` and acts on transitions:
  - into `unlocked`: save `store.resumable()` as base64 keys with `storage.saveKeys`, then call `ports.onUnlockedChange(true, settings.lockTimeoutMinutes)`;
  - into `locked` or `signed-out`: call `storage.clearKeys()` and `ports.onUnlockedChange(false, null)`;
  - into `signed-out`: also call `storage.clearAccount()`.

  The subscription is installed before `resume`.
- **Request handling.** Every answer has the shape `{ ok: true, ...data }` or `Failure`:
  - `getState`:
    - On `unlocked`, call `store.sync()` first and ignore its errors; this is the sync-on-popup-open.
    - Then build `PopupState`. `items` contains only `status === "ok"` items with `deletedAt === null`, sorted by `name` with `localeCompare("ru")`.
    - `matches` comes from `matchItems(tab.url, items)`, using ids only.
    - `fillable` is true when the tab URL protocol is `http:` or `https:`.
    - The `two-factor` view is shown while a pending sign-in exists in the controller.
  - `signIn`:
    - Call `store.signIn(email, password, { name: "Chrome", type: "extension" })`.
    - On `two_factor_required`, keep `{ challengeToken, methods }` in controller memory and answer `{ ok: true, twoFactor: { methods: methods filtered to totp/recovery, webauthnOnly } }`, where `webauthnOnly = !methods.includes("totp") && !methods.includes("recovery")`.
    - On success answer `{ ok: true }`.
  - `twoFactor`: `store.completeTwoFactor(challengeToken, { method, code })`, then clear the pending state.
  - `cancelSignIn`: `store.cancelSignIn()` and clear the pending state.
  - `unlock`: `store.unlock(password)`.
  - `lock`: `store.lock("manual")`.
  - `signOut`: `store.signOut()`.
  - `getItem`: `ItemDetail` without the password or TOTP secret. An unknown id gives `not_found`.
  - `reveal`: `{ ok: true, password }`.
  - `totpCode`: `{ ok: true, code, secondsRemaining }`, computed with `totpNow(parseTotpSecret(secret), ports.now())`.
  - `copyField`: resolves the value (for `totp`, the current code) and calls `ports.copy(value)`.
  - `copyText`: `ports.copy(text)`.
  - `fill`: `ports.fill(id, tabId)`.
  - `getSettings`: `{ ok: true, serverUrl, email, lockTimeoutMinutes }`. The last two are `null` unless unlocked or cached.
  - `setServer`:
    1. Normalise the URL by trimming it and removing a trailing `/`.
    2. Accept only `https:`, or `http:` with host `localhost` or `127.0.0.1`. Anything else gives `invalid_server`.
    3. `GET ${url}/api/v1/health` with `ports.fetch` must return JSON `{ status: "ok" }`; otherwise `server_unreachable`.
    4. If a store exists and is not `signed-out`, call `store.signOut()`.
    5. `storage.clearAccount()`, `storage.clearKeys()`, `storage.setServerUrl(url)`, then rebuild the store.
  - `offscreenDone`: handled in Task 5. Until then answer `{ ok: true }`.
- **Errors.** `errors.ts` exports `toErrorCode(error: unknown): ErrorCode`:

| Error | Code |
|---|---|
| `WrongPasswordError` | `wrong_password` |
| `NetworkError` | `network` |
| `VaultLockedError` / `NotLockedError` | `locked` |
| `ApiError` `invalid_credentials` | `wrong_password` |
| `ApiError` `invalid_two_factor` | `invalid_two_factor` |
| `ApiError` `two_factor_setup_required` | `two_factor_setup_required` |
| `ApiError` `account_disabled` | `account_disabled` |
| `ApiError` `rate_limited` | `rate_limited` |
| `ApiError` `session_expired` | `session_expired` |
| anything else | `unknown` |

  It never reads `error.message`.

**Router:**
- `route` first runs `isTrustedSender(sender, chrome.runtime.id, chrome.runtime.getURL(""))`. If that fails, it answers `{ ok: false, error: "forbidden" }`.
- Next it runs `Request.safeParse`. If that fails, it answers `forbidden` as well.
- Otherwise it calls `controller.handle(request)` and wraps any thrown error with `toErrorCode`.

**`schedule.ts`:** `createSchedule(chromeApi)` returns `onUnlockedChange(unlocked, minutes)`:
- when unlocked: `chrome.idle.setDetectionInterval(Math.max(15, minutes * 60))` and `chrome.alarms.create("sync", { periodInMinutes: 5 })`;
- when not unlocked: `chrome.alarms.clear("sync")`.

`index.ts` adds two listeners: `chrome.idle.onStateChanged`, where `idle` or `locked` calls `controller.lock()`, and `chrome.alarms.onAlarm` for `"sync"`, which calls `controller.sync()`.

**`index.ts` (composition root):**
- Register every listener synchronously at module top level: `runtime.onMessage`, `idle.onStateChanged`, `alarms.onAlarm`, `commands.onCommand` (Task 5).
- Each handler awaits `const ready = boot()`.
- `onMessage` returns `true` and calls `sendResponse` asynchronously.
- `activeTab(tabId)` is `chrome.tabs.get(tabId)` when an id is given. Otherwise it is `chrome.tabs.query({ active: true, lastFocusedWindow: true })`, ignoring tabs whose URL starts with `chrome.runtime.getURL("")`.
- `openTab(url)` is `chrome.tabs.create({ url })`.

- [ ] **Step 1: Write the failing tests**

`apps/extension/test/router.test.ts` uses a stub controller object whose `handle` records calls:

```ts
import { describe, expect, test, vi } from "vitest";
import { route } from "../src/background/router";

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
globalThis.chrome = {
  runtime: { id: EXT_ID, getURL: (p: string) => `chrome-extension://${EXT_ID}/${p}` },
} as unknown as typeof chrome;

describe("route", () => {
  const controller = { handle: vi.fn(async () => ({ ok: true, password: "secret" })) };
  test("a page context cannot reveal a password", async () => {
    const answer = await route({ type: "reveal", id: "x" }, { id: EXT_ID, url: "https://evil.example/" }, controller as never);
    expect(answer).toEqual({ ok: false, error: "forbidden" });
    expect(controller.handle).not.toHaveBeenCalled();
  });
  test("malformed messages are forbidden; good ones reach the controller", async () => {
    const popup = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` };
    expect(await route({ type: "reveal" }, popup, controller as never)).toEqual({ ok: false, error: "forbidden" });
    expect(await route({ type: "reveal", id: "x" }, popup, controller as never)).toEqual({ ok: true, password: "secret" });
  });
  test("thrown errors become codes, never messages", async () => {
    const failing = { handle: vi.fn(async () => { throw new Error("contains secret"); }) };
    const popup = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` };
    expect(await route({ type: "lock" }, popup, failing as never)).toEqual({ ok: false, error: "unknown" });
  });
});
```

`apps/extension/test/server/controller.test.ts` runs against a real test server, started like `packages/shared/client/test/helpers.ts` `useServer`. Use `fakeStorageArea` from `../fake-chrome` and stub ports. Write a local helper `registerWithItem(server)` that:
1. creates an invite (`server.createInvite()`);
2. registers through `AuthService`;
3. signs a plain `VaultStore` in and creates a login `{ name: "Mail", username: "alice", password: "pw-secret-1", uris: [{ uri: "https://login.a.localhost", match: "domain" }], totp: "JBSWY3DPEHPK3PXP" }`;
4. signs that store out.

Test cases:

```ts
test("signs in, survives a restart via session keys, and locks clean", async () => {
  // storage with serverUrl = server.baseUrl minus "/api/v1"
  // c1 = await ExtensionController.create(storage, ports)
  // c1.handle({type:"signIn",...}) → {ok:true}; getState(tab https://login.a.localhost/) → unlocked, matches.thisSite = [itemId]
  // session.data.keys defined; JSON.stringify(local.data) has no "pw-secret-1" and no master password
  // c2 = await ExtensionController.create(await openStorage({local, session}), ports)  // restart
  // c2 getState → view "unlocked" without a password
  // c2.handle({type:"lock"}) → session.data.keys undefined; getState → "locked"
});
test("reveal and totpCode return values only for known ids", async () => { /* reveal → password; totpCode → 6 digits; unknown id → not_found */ });
test("setServer rejects plain http to a remote host and unreachable servers", async () => {
  // "http://pm.example.com" → invalid_server; "https://127.0.0.1:1" → server_unreachable
});
test("a revoked session signs out and clears the cached vault", async () => {
  // sign in; revoke via a second client's api.revokeSession or server control; c.handle({type:"getState"}) → signed-out; local.data has no "cache" and no "token"
});
test("an account with WebAuthn only reports webauthnOnly", async () => {
  // registerAuthenticator via the server test helper (or skip with a mocked store if no helper exists for the client side)
});
```

Before writing the WebAuthn-only test, check `apps/server/test/helpers.ts` (`registerAuthenticator`) and `apps/server/test/soft-authenticator.ts`. If they cannot be reused from this package without heavy coupling, test the mapping on a stub `VaultStore` whose `signIn` returns `{ status: "two_factor_required", methods: ["webauthn"], challengeToken: "c" }`, and say so in the report. Fill in every comment above as a real assertion; none may stay a comment.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @pm/extension exec vitest run`

Expected: FAIL, because `route` and `ExtensionController` do not exist.

- [ ] **Step 3: Implement** `errors.ts`, `router.ts`, `schedule.ts` and `controller.ts`, then rewrite `index.ts` per the contract above.

- [ ] **Step 4: Run the tests and the build**

Run: `pnpm --filter @pm/extension exec vitest run`, then `pnpm --filter @pm/extension build`.

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/extension pnpm-lock.yaml
git commit -m "feat(extension): service-worker session controller with resume, idle lock and sender-checked router"
```

---

### Task 5: Fill and clipboard — page functions, frame selection, offscreen document

**Files:**
- Create: `apps/extension/src/page/fields.ts`, modify `src/page/entry.ts`
- Create: `apps/extension/src/background/fill.ts`, `src/background/clipboard.ts`, modify `src/offscreen/index.ts`, `offscreen.html`
- Modify: `apps/extension/src/background/index.ts` (wire the `fill`, `copy` and `offscreenDone` handlers and `commands.onCommand`)
- Modify: `apps/extension/vitest.config.ts` (add a `browser` project for `test/page/**/*.test.ts`, mirroring the `@pm/ui` config but without React)
- Test: `apps/extension/test/page/fields.test.ts` (browser mode), `apps/extension/test/fill.test.ts` (Node)

**Interfaces:**
- Consumes: `frameAccepts`, `hotkeyChoice`, `matchItems` (Task 1); `ExtensionController.credentials`, `.items()` and `FillOutcome` (Task 4).
- Produces:

```ts
// page/fields.ts — must not import anything; it runs inside pages
export type ScoutReport = { origin: string; pathname: string; hasUsername: boolean; hasPassword: boolean };
export function isVisible(el: HTMLInputElement): boolean;
export function findFields(doc: Document): { username: HTMLInputElement | null; password: HTMLInputElement | null };
export function scout(): ScoutReport;
export function insert(expected: { origin: string; pathname: string | null }, values: { username: string | null; password: string | null }): { filled: ("username" | "password")[] };
// background/fill.ts
export type FrameReport = ScoutReport & { frameId: number };
export function chooseFrame(reports: FrameReport[], uri: { uri: string; match: "domain" | "host" | "exact" }):
  { frameId: number; expected: { origin: string; pathname: string | null } } | { error: "no_fields" | "origin_mismatch" };
export function createFiller(deps: FillerDeps): { fill(itemId: string, tabId: number): Promise<FillOutcome>; fillActiveTab(): Promise<void> };
// background/clipboard.ts
export function createClipboard(chromeApi): { copy(text: string): Promise<void>; done(): Promise<void> };
```

**Field rules (`fields.ts`):**
- `isVisible`: the bounding rect has width > 0 and height > 0; the computed `opacity` is above 0; `visibility` is not `hidden`; `display` is not `none`; the element's rect intersects the document `[0, scrollWidth] × [0, scrollHeight]`; it is not `disabled` and not `readOnly`.
- The password field is chosen in this order: visible `input[type=password]` elements; the one with `autocomplete~="current-password"` if present; otherwise the first.
- The username field is chosen in this order:
  1. within the password's `form` (or the document when there is no form), a visible input whose `autocomplete` token list contains `username` or `email`;
  2. otherwise, the closest preceding visible `input[type=text]` or `input[type=email]` before the password in document order;
  3. with no password field: the rule-1 match in the document, then the first visible `input[type=email]`.
- `scout()` returns `{ origin: location.origin, pathname: location.pathname, hasUsername, hasPassword }`.
- `insert(expected, values)`:
  1. Does nothing (`filled: []`) if `location.origin !== expected.origin`, or if `expected.pathname !== null && location.pathname !== expected.pathname`.
  2. Re-runs `findFields`.
  3. Sets each value with `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v)`, then dispatches `input` and `change` with `{ bubbles: true }`.
  4. Focuses the password field last.
- `entry.ts`: `(globalThis as any).__pmPage = { scout, insert };`

**Fill orchestration (`createFiller`):**
- `fill(itemId, tabId)`:
  1. `creds = controller.credentials(itemId)`. If it is missing or has no password and no username, the result is `not_found`.
  2. `tab = chrome.tabs.get(tabId)`. If the URL is not `http(s)`, the result is `not_fillable`.
  3. `match = matchItems(tab.url, [{id, payload}])` gives the item's best URI. With no match (the user chose «Заполнить» on a record for another site), use the first URI that `parseItemUri` accepts. With no URIs at all, the result is `origin_mismatch`.
  4. Inject `page.js` into all frames with `executeScript({ target: { tabId, allFrames: true }, files: ["page.js"] })`. A rejection (forbidden page) gives `not_fillable`.
  5. Collect reports with `executeScript({ target: { tabId, allFrames: true }, func: () => globalThis.__pmPage.scout() })` and validate each `result` with a Zod `ScoutReport` schema. Drop invalid ones.
  6. `chooseFrame(reports, uri)`.
  7. Call `executeScript({ target: { tabId, frameIds: [frameId] }, func: (e, v) => globalThis.__pmPage.insert(e, v), args: [expected, { username, password }] })` and validate the result.
  8. If `filled` includes `password` and `creds.totp` is set, copy the current TOTP code and set `totpCopied: true`.
  9. If `filled` is empty, the result is `no_fields`.
- `chooseFrame`:
  - candidates are reports where `hasUsername || hasPassword`;
  - accepted candidates are those that pass `frameAccepts(origin, uri)`;
  - with no candidates, the result is `no_fields`;
  - with candidates but none accepted, the result is `origin_mismatch`;
  - otherwise prefer reports with `hasPassword`, then `frameId === 0`, then the lowest `frameId`;
  - `expected.pathname` is the URI's pathname for `exact`, otherwise `null`.
- `fillActiveTab()`:
  1. Find the active tab.
  2. If the store is not unlocked, call `chrome.action.openPopup()` (swallow its errors) and stop.
  3. `choice = hotkeyChoice(matchItems(tab.url, controller.items()))`. On `fill`, run `fill(choice.match.id, tab.id)`; otherwise open the popup.
- `index.ts`:
  - `chrome.commands.onCommand` with `"fill-login"` calls `filler.fillActiveTab()`;
  - `self.pmFillActiveTab = () => filler.fillActiveTab()` is exposed for E2E. It sits on the worker's own global and pages cannot reach it.

**Clipboard (`createClipboard`):**
- `copy(text)`:
  1. Make sure the offscreen document exists: `chrome.offscreen.createDocument({ url: "offscreen.html", reasons: ["CLIPBOARD"], justification: "Copy secrets and clear the clipboard after 30 seconds" })` unless `chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })` already lists it. Concurrent creations share one promise.
  2. Send `chrome.runtime.sendMessage({ target: "offscreen", type: "copy", text, clearAfterMs: 30_000 })`.
- `offscreen/index.ts`:
  - It listens only for messages with `target === "offscreen"` from `sender.id === chrome.runtime.id`.
  - On `copy`, it writes with `navigator.clipboard.writeText(text)`, falling back to a hidden `textarea` with `document.execCommand("copy")`. It replaces the pending timer.
  - After `clearAfterMs`, it writes `""` the same way and then sends `{ type: "offscreenDone" }`.
- The router gets `offscreenDone` from the offscreen page, which is an extension page and so a trusted sender. It calls `clipboard.done()`, which runs `chrome.offscreen.closeDocument()` and swallows errors.

- [ ] **Step 1: Write the failing tests**

`apps/extension/test/page/fields.test.ts` runs in browser mode and builds DOM fixtures with `document.body.innerHTML = ...`:

```ts
import { beforeEach, describe, expect, test } from "vitest";
import { findFields, insert, isVisible, scout } from "../../src/page/fields";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("findFields", () => {
  test("picks the visible password and the username in the same form", () => {
    document.body.innerHTML = `
      <form><input id="u" type="text" autocomplete="username"><input id="p" type="password"></form>`;
    const f = findFields(document);
    expect(f.username?.id).toBe("u");
    expect(f.password?.id).toBe("p");
  });
  test("skips hidden, transparent, disabled and readonly fields", () => {
    document.body.innerHTML = `
      <input id="h" type="password" style="display:none">
      <input id="o" type="password" style="opacity:0">
      <input id="d" type="password" disabled>
      <input id="r" type="password" readonly>
      <input id="v" type="password">`;
    expect(findFields(document).password?.id).toBe("v");
    expect(isVisible(document.getElementById("o") as HTMLInputElement)).toBe(false);
  });
  test("prefers current-password and falls back to the preceding text field for the username", () => {
    document.body.innerHTML = `
      <input id="name" type="text"><input id="new" type="password" autocomplete="new-password">
      <input id="cur" type="password" autocomplete="current-password">`;
    const f = findFields(document);
    expect(f.password?.id).toBe("cur");
    expect(f.username?.id).toBe("name");
  });
  test("a username-only step finds the email field", () => {
    document.body.innerHTML = `<input id="e" type="email">`;
    expect(findFields(document)).toEqual({ username: document.getElementById("e"), password: null });
  });
});

describe("insert", () => {
  test("writes through the native setter, fires input and change, and checks the origin", () => {
    document.body.innerHTML = `<form><input id="u" type="text"><input id="p" type="password"></form>`;
    const seen: string[] = [];
    document.getElementById("u")?.addEventListener("input", () => seen.push("u:input"));
    document.getElementById("p")?.addEventListener("change", () => seen.push("p:change"));
    const wrong = insert({ origin: "https://evil.example", pathname: null }, { username: "a", password: "b" });
    expect(wrong.filled).toEqual([]);
    const ok = insert({ origin: location.origin, pathname: null }, { username: "alice", password: "pw" });
    expect(ok.filled).toEqual(["username", "password"]);
    expect((document.getElementById("u") as HTMLInputElement).value).toBe("alice");
    expect((document.getElementById("p") as HTMLInputElement).value).toBe("pw");
    expect(seen).toEqual(["u:input", "p:change"]);
    expect(document.activeElement?.id).toBe("p");
    expect(scout()).toMatchObject({ origin: location.origin, hasUsername: true, hasPassword: true });
  });
  test("refuses a different path for exact records", () => {
    document.body.innerHTML = `<input type="password">`;
    expect(insert({ origin: location.origin, pathname: "/not-here" }, { username: null, password: "x" }).filled).toEqual([]);
  });
});
```

`apps/extension/test/fill.test.ts` (Node):

```ts
import { describe, expect, test } from "vitest";
import { chooseFrame } from "../src/background/fill";

const report = (frameId: number, origin: string, hasPassword = true, hasUsername = true) => ({
  frameId, origin, pathname: "/", hasUsername, hasPassword,
});
const uri = { uri: "https://login.a.localhost", match: "domain" as const };

describe("chooseFrame", () => {
  test("never picks a cross-origin frame, even when it is the only one with fields", () => {
    expect(chooseFrame([report(0, "https://login.a.localhost", false, false), report(7, "https://other.b.localhost")], uri))
      .toEqual({ error: "origin_mismatch" });
  });
  test("reports no_fields when no frame has fields", () => {
    expect(chooseFrame([report(0, "https://login.a.localhost", false, false)], uri)).toEqual({ error: "no_fields" });
  });
  test("prefers an accepted frame with a password, then the top frame", () => {
    expect(chooseFrame([report(0, "https://login.a.localhost", false, true), report(3, "https://sso.a.localhost")], uri))
      .toEqual({ frameId: 3, expected: { origin: "https://sso.a.localhost", pathname: null } });
    expect(chooseFrame([report(5, "https://x.a.localhost"), report(0, "https://login.a.localhost")], uri))
      .toEqual({ frameId: 0, expected: { origin: "https://login.a.localhost", pathname: null } });
  });
  test("refuses an http frame for an https record and pins the path for exact", () => {
    expect(chooseFrame([report(0, "http://login.a.localhost")], uri)).toEqual({ error: "origin_mismatch" });
    expect(chooseFrame([report(0, "https://login.a.localhost")], { uri: "https://login.a.localhost/signin", match: "exact" }))
      .toEqual({ frameId: 0, expected: { origin: "https://login.a.localhost", pathname: "/signin" } });
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @pm/extension exec vitest run`

Expected: FAIL, because the modules are missing.

- [ ] **Step 3: Implement** `fields.ts`, `entry.ts`, `fill.ts`, `clipboard.ts` and `offscreen/index.ts`, then wire them in `index.ts`. `fields.ts` must have no imports at all: Vite inlines it into `page.js`, which runs in pages.

- [ ] **Step 4: Run the tests and the build**

Run: `pnpm --filter @pm/extension exec vitest run`, then `pnpm --filter @pm/extension build`.

Expected: PASS. `dist/page.js` must be an IIFE that assigns `globalThis.__pmPage`.

- [ ] **Step 5: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/extension
git commit -m "feat(extension): origin-checked fill into the chosen frame and an offscreen clipboard that clears itself"
```

---

### Task 6: Popup and options page, plus the E2E harness

**Files:**
- Create: `apps/extension/src/shared/send.ts`
- Create: `apps/extension/src/popup/{main.tsx,App.tsx,SignIn.tsx,TwoFactor.tsx,Unlock.tsx,VaultView.tsx,ItemRow.tsx,ItemDetail.tsx,Generator.tsx,SetupNeeded.tsx,errors.ts}`, `src/popup/index.css`
- Create: `apps/extension/src/options/{main.tsx,App.tsx}`
- Modify: `apps/extension/src/i18n/ru.ts`
- Create: `apps/extension/playwright.config.ts`, `e2e/{ports.ts,sites.ts,fixtures.ts,helpers.ts}`, `e2e/sites/{login.html,frame.html,form-in-frame.html}`, `e2e/popup.spec.ts`

**Interfaces:**
- Consumes: the `Request` and `PopupState`/`ListItem`/`ItemDetail` types and every handler (Tasks 3–5); `@pm/ui` (`Button`, `TextField`, `PasswordField`, `Banner`, `Spinner`, `IconButton`, `ConfirmDialog`, `SelectField`, `Checkbox`); `generatePassword`, `generatePassphrase`, `DEFAULT_PASSWORD_OPTIONS` and `DEFAULT_PASSPHRASE_OPTIONS` from `@pm/vault`.
- Produces:
  - `send<T>(request: Request): Promise<T | Failure>`. It wraps `chrome.runtime.sendMessage`. If the worker does not answer (a rejection or an `undefined` reply), it retries once after 200 ms and then returns `{ ok: false, error: "unknown" }`.
  - `errorMessage(code: ErrorCode): string`, mapped through `t()`.

**Strings for `ru.ts` (verbatim):**

| Key | Text |
|---|---|
| `setup.title` | Укажите адрес сервера |
| `setup.open` | Открыть настройки |
| `signIn.title` | Вход |
| `signIn.email` | Email |
| `signIn.password` | Мастер-пароль |
| `signIn.submit` | Войти |
| `twoFactor.title` | Второй фактор |
| `twoFactor.totp` | Код из приложения |
| `twoFactor.recovery` | Код восстановления |
| `twoFactor.code` | Код |
| `twoFactor.submit` | Подтвердить |
| `twoFactor.cancel` | Отмена |
| `twoFactor.webauthnOnly` | В расширении вход по ключу безопасности недоступен. Используйте код восстановления или подключите приложение-аутентификатор в веб-хранилище |
| `unlock.title` | Хранилище заблокировано |
| `unlock.submit` | Разблокировать |
| `unlock.signOut` | Выйти |
| `vault.search` | Поиск |
| `vault.thisSite` | Этот сайт |
| `vault.sameDomain` | Другие на {domain} |
| `vault.all` | Все записи |
| `vault.empty` | Хранилище пусто |
| `vault.nothingFound` | Ничего не найдено |
| `vault.offline` | Нет связи с сервером — показаны данные из кэша |
| `vault.fill` | Заполнить |
| `vault.copyUsername` | Копировать логин |
| `vault.copyPassword` | Копировать пароль |
| `vault.copied` | Скопировано, буфер очистится через 30 с |
| `vault.filled` | Заполнено |
| `vault.totpCopied` | Код 2FA скопирован |
| `vault.lock` | Заблокировать |
| `vault.web` | Веб-хранилище |
| `vault.settings` | Настройки |
| `vault.generator` | Генератор |
| `item.back` | Назад |
| `item.username` | Логин |
| `item.password` | Пароль |
| `item.show` | Показать |
| `item.hide` | Скрыть |
| `item.totp` | Код 2FA |
| `item.copy` | Копировать |
| `item.uris` | Адреса |
| `item.notes` | Заметки |
| `item.openWeb` | Открыть в веб-хранилище |
| `generator.length` | Длина |
| `generator.passphrase` | Парольная фраза |
| `generator.words` | Слов |
| `generator.regenerate` | Сгенерировать заново |
| `generator.copy` | Копировать |
| `options.title` | Настройки расширения |
| `options.server` | Адрес сервера |
| `options.save` | Сохранить |
| `options.saved` | Адрес сервера сохранён |
| `options.changeConfirmTitle` | Сменить сервер? |
| `options.changeConfirmText` | Вы выйдете из аккаунта, кэш будет удалён |
| `options.account` | Аккаунт |
| `options.signOut` | Выйти |
| `options.lockTimeout` | Автоблокировка через {minutes} мин |
| `options.lockTimeoutEdit` | Изменить в веб-хранилище |
| `error.forbidden` | Действие запрещено |
| `error.network` | Не удалось подключиться к серверу |
| `error.server_unreachable` | Сервер не отвечает по этому адресу |
| `error.invalid_server` | Нужен адрес https:// (или http://localhost для разработки) |
| `error.wrong_password` | Неверный мастер-пароль |
| `error.invalid_two_factor` | Неверный код |
| `error.two_factor_setup_required` | Администратор требует второй фактор. Настройте его в веб-хранилище |
| `error.account_disabled` | Аккаунт отключён |
| `error.rate_limited` | Слишком много попыток, попробуйте позже |
| `error.session_expired` | Сессия завершена — войдите снова |
| `error.locked` | Хранилище заблокировано |
| `error.no_fields` | На этой странице не найдено подходящих полей |
| `error.origin_mismatch` | Страница не соответствует сайту записи — заполнение отменено |
| `error.not_fillable` | На этой странице заполнение недоступно |
| `error.not_found` | Запись не найдена |
| `error.unknown` | Расширение не отвечает — попробуйте ещё раз |

**Popup behaviour contract:**
- **Size and opening.** `index.css` sets `html, body { width: 360px; min-height: 560px }` and imports Tailwind plus the `@pm/ui` styles the same way `apps/web/src/index.css` does. `App` reads an optional `?tab=<id>` query parameter and passes it as `tabId` in `getState` and `fill`. On mount it sends `getState` and renders the matching view.
- **Refreshing after actions.** After any mutating action (`signIn`, `twoFactor`, `unlock`, `lock`, `signOut`, `cancelSignIn`), the popup sends `getState` again.
- **Views:**
  - **`setup`:** `setup.title` and the button `setup.open`, which calls `chrome.runtime.openOptionsPage()`.
  - **`signed-out`:** a form with `signIn.email` and `signIn.password` (`PasswordField`) and the submit button `signIn.submit`.
    - An `ok` reply with `twoFactor` switches to the two-factor view using the returned methods.
    - An error is shown in `role="alert"` through `errorMessage`.
    - The password field is cleared after every attempt.
  - **`two-factor`:**
    - Radios for `totp` and `recovery` show only the available methods.
    - On `two_factor_setup_required` from sign-in, `error.two_factor_setup_required` is shown together with a `vault.web` button that opens `${serverUrl}/login`.
  - When `webauthnOnly` is true, `twoFactor.webauthnOnly` is shown in `role="status"` and the recovery code field is shown anyway: the request is sent with `method: "recovery"`, and the server decides.
    - The field `twoFactor.code` has `autocomplete="one-time-code"`. The buttons are `twoFactor.submit` and `twoFactor.cancel`.
  - **`locked`:** `unlock.title`, the email if known, `signIn.password`, `unlock.submit`, and the link `unlock.signOut`. The password field is cleared after every attempt.
  - **`unlocked`:**
    - A `TextField` `vault.search` with `autoFocus`. With an empty query, it shows sections `vault.thisSite` and `vault.sameDomain` (with `{domain}`) when they are not empty, then `vault.all`.
    - With a query, one flat list filtered case-insensitively on `name`, `username` and `uris`.
    - Each section is a `<ul role="list" aria-label={section title}>` of `ItemRow`.
    - When the vault has no items, `vault.empty` is shown. When the query matches nothing, `vault.nothingFound` is shown.
  - **`ItemRow`:**
    - A button with the name and the username as the accessible name. Clicking it opens `ItemDetail`.
    - Icon buttons with `aria-label` `vault.fill` (only for logins when `fillable`), `vault.copyUsername` (when a username exists) and `vault.copyPassword` (when `hasPassword`).
    - The result appears in one shared `role="status"` line: `vault.copied`, or `vault.filled` (plus `vault.totpCopied` when `totpCopied`), or `errorMessage(error)`.
  - **`ItemDetail`:**
    - A `item.back` button, then the username with copy, then the password masked as `••••••••`.
    - `item.show` sends `reveal` and keeps the plaintext only in component state; `item.hide` drops it. Leaving the detail view drops it as well.
    - Copying the password sends `copyField`, not the revealed text.
    - When `hasTotp`, it sends `totpCode` on mount and again whenever `secondsRemaining` reaches 0. It shows the code and the seconds left, plus a copy button that sends `copyField` with `totp`.
    - URIs are links only when `parseItemUri` gives `http(s)`, with `target="_blank" rel="noopener noreferrer"`. Notes appear in a `<pre class="whitespace-pre-wrap">`.
    - `item.openWeb` calls `chrome.tabs.create({ url: `${serverUrl}/vault?item=${id}` })`.
  - **Footer:** `vault.generator` toggles the `Generator` panel. `vault.lock` sends `lock`. `vault.web` opens `${serverUrl}/vault`. `vault.settings` calls `openOptionsPage()`.
  - **Offline:** when `online === false`, a `Banner` shows `vault.offline` above the list.
- **`Generator`:**
  - A length number field, 8–128, default 20.
  - Character-class checkboxes, using the `PasswordOptions` field names with Russian labels: «Строчные», «Заглавные», «Цифры», «Символы».
  - The `generator.passphrase` switch with `generator.words` (3–10, default 5).
  - The value is shown in monospace, with `generator.regenerate` and `generator.copy` (which sends `copyText`). Options live only in component state.

**Options behaviour contract:**
- On mount it sends `getSettings`.
- The `options.server` field is prefilled. `options.save` sends `setServer`.
  - When an account is signed in (`email !== null`), saving first opens a `ConfirmDialog` with `options.changeConfirmTitle` and `options.changeConfirmText`.
  - Success shows `options.saved` in `role="status"`; an error shows `errorMessage` in `role="alert"`.
- When `email` is set, an `options.account` section shows the email and an `options.signOut` button.
- When `lockTimeoutMinutes` is set, it shows `options.lockTimeout` with `{minutes}`, plus a link `options.lockTimeoutEdit` to `${serverUrl}/settings/account` that opens in a new tab.

**E2E harness:**
- **`e2e/ports.ts`:** `API_PORT = 18787`, `CONTROL_PORT = 18788`, `PROXY_PORT = 18789`, `SITES_PORT = 18790`.
- **`e2e/sites.ts`** is a Node `http` server run with `tsx`:
  - On `SITES_PORT` it serves `e2e/sites/*.html` for any `Host`. Chromium resolves `*.localhost` to loopback, so `http://login.a.localhost:18790/login.html` and `http://other.b.localhost:18790/form-in-frame.html` work.
  - On `PROXY_PORT` it runs a small HTTP proxy that forwards to `127.0.0.1:API_PORT`.
  - `POST /proxy/off` makes the proxy reset every connection until `POST /proxy/on`. Both control routes live on `SITES_PORT`, and `GET /health` on `SITES_PORT` returns 200.
  - The extension's server URL is `http://localhost:18789`.
- **Fixture pages:**
  - `login.html`: a form with `<input id="username" autocomplete="username">` and `<input id="password" type="password">`. It sets `window.inputEvents = 0` and increments it on every `input` event.
  - `frame.html`: top page `login.a.localhost` with no fields and `<iframe src="http://other.b.localhost:18790/form-in-frame.html">`.
  - `form-in-frame.html`: the same form as `login.html`.
- **`playwright.config.ts`:**
  - `workers: 1`, `timeout: 120_000`, `retries: process.env.CI ? 1 : 0`, `testDir: "./e2e"`.
  - `globalSetup` runs `pnpm build` once, unless `PM_EXT_SKIP_BUILD=1` is set.
  - `webServer` starts two commands:
    - `pnpm exec tsx ../web/e2e/backend.ts`, waiting on `http://127.0.0.1:18788/health`;
    - `pnpm exec tsx e2e/sites.ts`, waiting on `http://127.0.0.1:18790/health`.
- **`e2e/fixtures.ts`** extends `test` with:
  - `context`: `chromium.launchPersistentContext("", { channel: "chromium", args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`] })`;
  - `extensionId`, taken from the service worker URL, waiting with `context.waitForEvent("serviceworker")` when none is registered yet;
  - `worker`: the service worker.
  - It also copies the web suite's console guard: any `console.error` on extension pages fails the test.
- **`e2e/helpers.ts`:**
  - `createUserWithLogin(opts)` runs in Node:
    1. `initCrypto()`;
    2. get an invite from `http://127.0.0.1:18788/invite`;
    3. `AuthService.register`;
    4. sign a `VaultStore` in against `http://127.0.0.1:18787/api/v1`;
    5. create the requested logins (and optionally enable TOTP via `api.totpSetup`/`totpConfirm` with `totpNow`);
    6. sign out.

    It returns `{ email, password, totpSecret?, totpConfirmedAt? }`, where `totpConfirmedAt` is the `Date.now()` used for the confirming code.
  - `nextTotpStepStart(afterMs)` waits until the 30-second TOTP step after the one containing `afterMs` has begun, then returns `Date.now()`. It is a port of `apps/web/e2e/helpers.ts` `freshTotp`.
  - `configureServer(page, extensionId)` opens `options.html`, fills `http://localhost:18789` and saves.
  - `openPopup(context, extensionId, tabId?)` opens `popup.html?tab=<id>` in a new page.
  - `tabIdOf(worker, url)` evaluates `chrome.tabs.query({ url })` in the worker.

- [ ] **Step 1: Write the failing E2E tests**

`apps/extension/e2e/popup.spec.ts`:

```ts
import { expect, test } from "./fixtures";
import { configureServer, createUserWithLogin, openPopup, tabIdOf } from "./helpers";

const LOGIN = "http://login.a.localhost:18790/login.html";

test("first run: set the server, sign in, see this site's record and fill it", async ({ context, extensionId, worker }) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Сайт A", username: "alice", password: "fill-secret-1", uri: "http://login.a.localhost:18790", match: "domain" }],
  });
  const settings = await context.newPage();
  await configureServer(settings, extensionId);
  const site = await context.newPage();
  await site.goto(LOGIN);
  const tabId = await tabIdOf(worker, LOGIN);

  const popup = await openPopup(context, extensionId, tabId);
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  const thisSite = popup.getByRole("list", { name: "Этот сайт" });
  await expect(thisSite.getByRole("button", { name: /Сайт A/ })).toBeVisible();

  await thisSite.getByRole("button", { name: "Заполнить" }).click();
  await expect(popup.getByRole("status")).toHaveText("Заполнено");
  await expect(site.locator("#username")).toHaveValue("alice");
  await expect(site.locator("#password")).toHaveValue("fill-secret-1");
  expect(await site.evaluate(() => (window as unknown as { inputEvents: number }).inputEvents)).toBeGreaterThan(0);
});

test("a cross-origin iframe never receives credentials", async ({ context, extensionId, worker }) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Сайт A", username: "alice", password: "frame-secret-1", uri: "http://login.a.localhost:18790", match: "domain" }],
  });
  await configureServer(await context.newPage(), extensionId);
  const site = await context.newPage();
  const frameUrl = "http://login.a.localhost:18790/frame.html";
  await site.goto(frameUrl);
  const popup = await openPopup(context, extensionId, await tabIdOf(worker, frameUrl));
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await popup.getByRole("list", { name: "Этот сайт" }).getByRole("button", { name: "Заполнить" }).click();
  await expect(popup.getByRole("status")).toHaveText("Страница не соответствует сайту записи — заполнение отменено");
  const frame = site.frameLocator("iframe");
  await expect(frame.locator("#password")).toHaveValue("");
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @pm/extension exec playwright test popup.spec.ts`

Expected: FAIL. The popup renders a placeholder, so there is no «Email» field.

- [ ] **Step 3: Implement** `send.ts`, the popup and options apps and the strings per the contracts, plus the harness files.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter @pm/extension exec vitest run`, then `pnpm --filter @pm/extension exec playwright test popup.spec.ts`.

Expected: PASS. Afterwards nothing is listening on 18787–18790.

- [ ] **Step 5: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/extension pnpm-lock.yaml
git commit -m "feat(extension): popup and options UI with an E2E harness for the loaded extension"
```

---

### Task 7: Hardening E2E, CI and docs

**Files:**
- Create: `apps/extension/e2e/session.spec.ts`, `apps/extension/e2e/no-leaks.spec.ts`
- Modify: `package.json` (root `test:e2e`), `.github/workflows/ci.yml`, `README.md`

**Interfaces:**
- Consumes: everything above, including the E2E helpers and `self.pmFillActiveTab`.

- [ ] **Step 1: Write the failing E2E tests**

`apps/extension/e2e/session.spec.ts`:

```ts
import { expect, test } from "./fixtures";
import { configureServer, createUserWithLogin, nextTotpStepStart, openPopup, tabIdOf } from "./helpers";
import { parseTotpSecret, totpNow } from "@pm/vault";

const LOGIN = "http://login.a.localhost:18790/login.html";

async function signIn(popup: import("@playwright/test").Page, email: string, password: string) {
  await popup.getByLabel("Email").fill(email);
  await popup.getByLabel("Мастер-пароль").fill(password);
  await popup.getByRole("button", { name: "Войти" }).click();
}

test("the hotkey path fills a single match directly", async ({ context, extensionId, worker }) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Сайт A", username: "hot", password: "hotkey-secret-1", uri: "http://login.a.localhost:18790", match: "host" }],
  });
  await configureServer(await context.newPage(), extensionId);
  const site = await context.newPage();
  await site.goto(LOGIN);
  const popup = await openPopup(context, extensionId, await tabIdOf(worker, LOGIN));
  await signIn(popup, user.email, user.password);
  await expect(popup.getByRole("list", { name: "Этот сайт" })).toBeVisible();
  await popup.close();
  await site.bringToFront();
  await worker.evaluate(() => (self as unknown as { pmFillActiveTab: () => Promise<void> }).pmFillActiveTab());
  await expect(site.locator("#password")).toHaveValue("hotkey-secret-1");
});

test("signs in with a TOTP code", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({ logins: [], totp: true });
  await configureServer(await context.newPage(), extensionId);
  const popup = await openPopup(context, extensionId);
  await signIn(popup, user.email, user.password);
  await expect(popup.getByRole("heading", { name: "Второй фактор" })).toBeVisible();
  // The confirm step already used the current code; wait for the next step as apps/web/e2e/helpers.ts freshTotp does
  // (copy that helper into e2e/helpers.ts) instead of guessing the server's tolerance window.
  const { code } = await totpNow(parseTotpSecret(user.totpSecret ?? ""), await nextTotpStepStart(user.totpConfirmedAt ?? Date.now()));
  await popup.getByLabel("Код", { exact: true }).fill(code);
  await popup.getByRole("button", { name: "Подтвердить" }).click();
  await expect(popup.getByText("Хранилище пусто")).toBeVisible();
});

test("stays unlocked after the worker is stopped; lock clears session keys", async ({ context, extensionId }) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Переживёт", username: "u", password: "restart-secret-1", uri: "http://login.a.localhost:18790", match: "domain" }],
  });
  const settings = await context.newPage();
  await configureServer(settings, extensionId);
  let popup = await openPopup(context, extensionId);
  await signIn(popup, user.email, user.password);
  await expect(popup.getByRole("button", { name: /Переживёт/ })).toBeVisible();
  const cdp = await context.newCDPSession(settings);
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  await popup.close();
  popup = await openPopup(context, extensionId);
  await expect(popup.getByRole("button", { name: /Переживёт/ })).toBeVisible();
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await expect(popup.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  const session = await popup.evaluate(() => chrome.storage.session.get(null));
  expect(session).toEqual({});
});

test("unlocks from the cache offline and still fills", async ({ context, extensionId, worker, request }) => {
  const user = await createUserWithLogin({
    logins: [{ name: "Офлайн", username: "off", password: "offline-secret-1", uri: "http://login.a.localhost:18790", match: "domain" }],
  });
  await configureServer(await context.newPage(), extensionId);
  const site = await context.newPage();
  await site.goto(LOGIN);
  const tabId = await tabIdOf(worker, LOGIN);
  let popup = await openPopup(context, extensionId, tabId);
  await signIn(popup, user.email, user.password);
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  await request.post("http://127.0.0.1:18790/proxy/off");
  try {
    await popup.getByLabel("Мастер-пароль").fill("not the password");
    await popup.getByRole("button", { name: "Разблокировать" }).click();
    await expect(popup.getByRole("alert")).toHaveText("Неверный мастер-пароль");
    await popup.getByLabel("Мастер-пароль").fill(user.password);
    await popup.getByRole("button", { name: "Разблокировать" }).click();
    await expect(popup.getByText("Нет связи с сервером — показаны данные из кэша")).toBeVisible();
    await popup.getByRole("list", { name: "Этот сайт" }).getByRole("button", { name: "Заполнить" }).click();
    await expect(site.locator("#password")).toHaveValue("offline-secret-1");
  } finally {
    await request.post("http://127.0.0.1:18790/proxy/on");
  }
});
```

`apps/extension/e2e/no-leaks.spec.ts`:

```ts
import { expect, test } from "./fixtures";
import { configureServer, createUserWithLogin, openPopup } from "./helpers";

test("chrome.storage never holds plaintext; session is empty after lock", async ({ context, extensionId }) => {
  const secret = "leak-check-secret-ext-7";
  const user = await createUserWithLogin({
    logins: [{ name: "Утечка", username: "leak", password: secret, uri: "http://login.a.localhost:18790", match: "domain" }],
  });
  await configureServer(await context.newPage(), extensionId);
  const popup = await openPopup(context, extensionId);
  await popup.getByLabel("Email").fill(user.email);
  await popup.getByLabel("Мастер-пароль").fill(user.password);
  await popup.getByRole("button", { name: "Войти" }).click();
  await popup.getByRole("button", { name: /Утечка/ }).click();
  await popup.getByRole("button", { name: "Показать" }).click();
  await expect(popup.getByText(secret)).toBeVisible();

  const dump = await popup.evaluate(async () => JSON.stringify({
    local: await chrome.storage.local.get(null),
    session: await chrome.storage.session.get(null),
  }));
  expect(dump).not.toContain(secret);
  expect(dump).not.toContain(user.password);
  expect(dump).not.toContain("Утечка");
  expect(JSON.parse(dump).session.keys).toBeDefined();

  await popup.getByRole("button", { name: "Назад" }).click();
  await popup.getByRole("button", { name: "Заблокировать" }).click();
  expect(await popup.evaluate(() => chrome.storage.session.get(null))).toEqual({});
});
```

- [ ] **Step 2: Run them to verify they fail or pass for the right reasons**

Run: `pnpm --filter @pm/extension exec playwright test session.spec.ts no-leaks.spec.ts`

Expected: the hotkey, restart, offline and leak tests exercise behaviour from Tasks 2–6.
- If any fails, fix the code it points at; never weaken the test.
- If all pass on the first run, state that in the report.

- [ ] **Step 3: Wire up CI and the docs**
- **Root `package.json`:** `"test:e2e": "pnpm --filter @pm/web test:e2e && pnpm --filter @pm/extension test:e2e"`.
- **`.github/workflows/ci.yml`:** keep the existing steps. Extension E2E runs as part of `pnpm test:e2e`. Add `PM_EXT_SKIP_BUILD` only if a separate `pnpm --filter @pm/extension build` step is added before it. Otherwise the Playwright `globalSetup` builds the extension.
- **`README.md`:**
  - Add `apps/extension` to the package list.
  - Add a «Расширение Chrome» section covering:
    - `pnpm --filter @pm/extension build`;
    - loading `apps/extension/dist` via `chrome://extensions` → «Режим разработчика» → «Загрузить распакованное»;
    - setting the server address on the options page;
    - the `Ctrl+Shift+L` hotkey;
    - that the extension E2E uses ports 18787–18790;
    - that publishing to the Chrome Web Store (unlisted) is a manual step: zip `dist`, then upload it in the developer dashboard.

- [ ] **Step 4: Run the full verification**

Run from the repo root: `pnpm format && pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`

Expected: everything passes. Nothing is left listening on 18787–18790 or 4173.

- [ ] **Step 5: Commit**

```bash
git add apps/extension package.json .github/workflows/ci.yml README.md
git commit -m "test(extension): restart, offline, TOTP, hotkey and no-leaks E2E; ci and docs"
```
