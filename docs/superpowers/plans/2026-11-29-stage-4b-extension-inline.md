# Stage 4b: Extension In-Page UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Icon and dropdown in page fields, generator with server-side drafts, save/update prompt after form submit, TOTP into code fields, two-step login memory, plus the stage 4a carry-over fixes.

**Architecture:** An untrusted content script (`content.js`, all frames) finds fields, draws an icon in a closed shadow root and mounts the trusted `inline.html` iframe, which talks only to the service worker using a per-frame nonce. Values still reach the page only through the stage 4a `chrome.scripting` path pinned to a `documentId`. Writes go through the existing `VaultStore` (`createItem` / `updateItem`).

**Tech Stack:** TypeScript 7, React 19, Vite 8 (IIFE builds for page scripts), Zod 4, Vitest 5.1.2 (node, browser mode, server project with testcontainers), Playwright 1.65.1, Chrome MV3.

**Spec:** `docs/superpowers/specs/2026-11-29-extension-inline-design.md` (with the 4a spec `docs/superpowers/specs/2026-11-29-extension-core-design.md` and the base spec §8).

## Global Constraints

- The content script never receives vault keys, item lists, match counts, lock state or record passwords. It only receives a nonce (or `null`), `{ pending: boolean }`, and the commands `closeInline` / `resizeInline`.
- Every SW decision about a content-script message uses `sender.tab.id`, `sender.frameId`, `sender.documentId` and `sender.url` (filled by Chrome), never values from the message body.
- Values go into pages only via `chrome.scripting.executeScript` pinned to `documentIds` (stage 4a path). No `postMessage` between the iframe and the page.
- Plaintext is never written to `chrome.storage` (local or session). Tab memory lives only in SW memory.
- Only `isTrusted` events open the dropdown, detect submits or record typing.
- Passwords are compared and saved exactly as typed (no trim). Usernames are compared case-insensitively after `trim()`.
- Password length limit 1000 characters, username 1000 (as in `LoginPayload`).
- Lifetimes: pending save 60 s; banner auto-close 30 s; first-step username 10 min; last filled item 5 min; draft 1 h; inline session 10 min max (and until closed/replaced).
- Nonce: 16 random bytes, base64url without padding (22 chars), from `crypto.getRandomValues`.
- At most one inline session per `(tabId, frameId)`; at most 20 icons per frame.
- Clickjacking guard: `IntersectionObserver` v2 with `trackVisibility: true`, `delay: 100`; clicks accepted only after `isVisible` held ≥ 500 ms.
- UI strings in Russian, in `apps/extension/src/i18n/ru.ts`; error text via `src/popup/errors.ts`.
- New error codes: `save_failed`, `conflict`, `inline_expired`.
- No new manifest permissions. Do not bypass pnpm `minimumReleaseAge`; add no new dependencies.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Rulings Made While Planning

- **R1.** The spec's `inlineGenerate` request is dropped: `inline.html` is a trusted extension page and generates passwords locally with `@pm/vault` exactly like the popup's `Generator`. The spec table is amended in Task 8. Cost if wrong: none (fewer messages).
- **R2.** "Old password goes to `passwordHistory`, trimmed to 10" is already done by `VaultStore.updateItem` (`withPasswordHistory`, `HISTORY_LIMIT`). `save.ts` passes the new payload and relies on it; Task 5 tests that history appears. Cost if wrong: none.
- **R3.** Fix 4 (`setDetectionInterval` at every SW start) already happens: `ExtensionController.create` resumes, `#mirror` sees `locked → unlocked` and calls `onUnlockedChange(true, minutes)`, which sets the interval. Task 1 adds a test pinning that instead of new code. Cost if wrong: idle locking after a worker restart would use Chrome's default 60 s interval.
- **R4.** `use_dynamic_url: true` is tried first. If the E2E in Task 8 shows that `chrome.runtime.getURL("inline.html")` in the content script does not load with it, set `use_dynamic_url: false`, record the deviation in the spec, and keep the nonce as the protection. Cost if wrong: pages can detect that the extension is installed.
- **R5.** `web_accessible_resources` lists only `inline.html`; sub-resources of an extension page are same-origin loads. If Task 8 shows blocked `assets/*` loads, add `"assets/*"` and note it. Cost if wrong: a slightly larger fingerprint surface.

## Review Focus

1. **SPA re-renders replace the input node** (React swaps the `<input>`): the icon follows the new node, there are never two icons for one field, and removed nodes lose their icons. Pinned in Task 6 (`detect` browser test).
2. **Two tabs of the same site in progress at once**: pending save, first-step username, draft and last-filled item are per tab and never leak across tabs. Pinned in Task 3 (`tabs.test.ts`).
3. **Navigation or reload while the dropdown is open**: the old nonce is rejected after the document changes (`documentId` differs), and a fill can never land in the new document. Pinned in Task 3 and Task 5.
4. **Field inside a scrolled container** (`overflow: auto` div, not the window): the icon tracks the field on container scroll. Pinned in Task 6 (`icon` browser test).
5. **Passwords with spaces or non-ASCII characters**: saved and compared exactly as typed; only usernames are trimmed and case-folded. Pinned in Task 2 (`save-plan.test.ts`).

---

## File Structure

**`packages/shared/client`**
- Modify `src/vault-store.ts` — `lock()` leaves a pending/completing 2FA sign-in alone.
- Test `test/vault-store-core.test.ts`.

**`packages/shared/vault`**
- Create `src/save-plan.ts` — `planSave`, `newLoginPayload`, `draftName` helpers (pure).
- Modify `src/index.ts` — export.
- Test `test/save-plan.test.ts`.

**`apps/extension`**
- `src/page/fields.ts` — field classification (`classify`, `findFields` narrowed, `findNewPasswordFields`, `findOtpField`), new page functions `insertNewPassword`, `insertOtp`.
- `src/page/entry.ts` — expose the new functions on `__pmPage`.
- `src/shared/messages.ts` — `inline*` requests, new error codes, nonce schema.
- `src/shared/content-messages.ts` (new) — `ContentRequest`, `ToContent`, `isContentSender`.
- `src/background/tabs.ts` (new) — `TabMemory`: inline sessions, pending save, first step, last filled, draft.
- `src/background/save.ts` (new) — `commitSave`, `createDraft`.
- `src/background/fill.ts` — fill limited to a session document; `fillGenerated`, `fillOtp`; first-step preference in `fillActiveTab`.
- `src/background/controller.ts` — content and inline handlers, tab memory wiring, idle/setServer fixes.
- `src/background/router.ts` — route trusted pages and content scripts separately.
- `src/background/index.ts` — idle lock only when unlocked, tab removal, SW→content messaging port.
- `src/background/errors.ts` — map `ConflictError`.
- `src/content/{index,detect,icon,frame,submit}.ts` (new).
- `src/inline/{main.tsx,App.tsx,Dropdown.tsx,GeneratorPanel.tsx,OtpList.tsx,SaveBanner.tsx,visibility.ts}` (new), `inline.html` (new).
- `src/popup/errors.ts`, `src/i18n/ru.ts` — strings.
- `public/manifest.json`, `vite.config.ts`, `vite.page.config.ts`, `package.json` (build script).
- Tests: `test/page/fields.test.ts`, `test/content/*.test.ts` (browser), `test/inline/visibility.test.ts` (browser), `test/tabs.test.ts`, `test/content-messages.test.ts`, `test/router.test.ts`, `test/fill.test.ts`, `test/save.test.ts`, `test/server/controller.test.ts`, `test/server/inline.test.ts`.
- E2E: `e2e/sites.ts`, `e2e/sites/{inline-login,step1,step2,register,change,otp,header-search,clickjack}.html`, `e2e/helpers.ts`, `e2e/inline.spec.ts`, `e2e/save.spec.ts`, `e2e/session.spec.ts`, `e2e/no-leaks.spec.ts`.

**`apps/web`**
- Create `e2e/clean-vite-lock.mjs`; modify `playwright.config.ts` webServer command.

The vitest browser project's `include` becomes `["test/page/**/*.test.ts", "test/content/**/*.test.ts", "test/inline/**/*.test.ts"]`, and the node project's `exclude` gains `"test/content/**"` and `"test/inline/**"` (Task 6 / Task 7).

---

### Task 1: Carry-over fixes from stage 4a

**Files:**
- Modify: `packages/shared/client/src/vault-store.ts` (`lock`, ~line 253)
- Test: `packages/shared/client/test/vault-store-core.test.ts`
- Modify: `apps/extension/src/background/controller.ts` (`lock`, `#open`)
- Modify: `apps/extension/src/background/index.ts` (idle listener)
- Modify: `apps/extension/src/page/fields.ts` (`findFields` password-less branch)
- Test: `apps/extension/test/page/fields.test.ts`, `apps/extension/test/server/controller.test.ts`
- Create: `apps/web/e2e/clean-vite-lock.mjs`; Modify: `apps/web/playwright.config.ts`

**Interfaces:**
- Produces: `VaultStore.lock()` semantics — never discards a pending or completing two-factor sign-in; still aborts an in-flight unlock/resume and closes an open session. `ExtensionController.lock()` locks only an unlocked store. `findFields(doc)` (unchanged signature) with the narrowed password-less rule; it exports `isSearchField(el)` for later tasks.

- [ ] **Step 1: Failing client test — lock keeps a pending 2FA sign-in**

In `vault-store-core.test.ts`, inside the `concurrency` describe, add (reuse the file's existing helpers for a TOTP user; if the file has none, register with `env` the same way `auth-service.test.ts` enables TOTP):

```ts
test("lock() while a two-factor sign-in waits keeps it pending", async () => {
  const u = await totpUser(env); // { email, password, secret, store, clock }
  const result = await u.store.signIn(u.email, u.password, DEVICE);
  if (result.status !== "two_factor_required") throw new Error("expected a challenge");
  u.store.lock("timeout");
  expect(u.store.isSignInPending()).toBe(true);
  const { code } = await totpNow(parseTotpSecret(u.secret), await nextStep(u.confirmedAt));
  await u.store.completeTwoFactor(result.challengeToken, { method: "totp", code });
  expect(u.store.getSnapshot().state).toBe("unlocked");
});

test("lock() during an unlock still aborts it", async () => {
  const a = await signedInClient(env);
  a.store.lock();
  const unlocking = a.store.unlock(a.password);
  a.store.lock("timeout");
  await unlocking.catch(() => {});
  expect(a.store.getSnapshot().state).toBe("locked");
});
```

`totpUser` / `nextStep` are small helpers you add at the top of the file if absent: register via `AuthService`, `api.totpSetup()`, confirm with `totpNow`, wait for the next 30 s step before using a code (the server refuses replays) — same approach as `apps/extension/e2e/helpers.ts` `nextTotpStepStart`.

- [ ] **Step 2: Run, expect the first test to FAIL**

Run: `pnpm --filter @pm/client exec vitest run test/vault-store-core.test.ts -t "lock()"`
Expected: first test FAILS (`isSignInPending()` is false); the second passes.

- [ ] **Step 3: Change `lock()`**

```ts
lock(reason: LockReason = "manual"): void {
  // A pending or completing two-factor sign-in has no session to lock; an idle or screen-lock
  // event must not throw it away (the user is typing the code). cancelSignIn() abandons it.
  const signingIn = this.#pendingEncKey !== null || this.#completingGeneration === this.#generation;
  if (!this.#session && signingIn) return;
  this.#generation += 1;
  this.#discardPending();
  if (!this.#session) return;
  this.#closeSession();
  this.#setSnapshot({ state: "locked", reason });
}
```

- [ ] **Step 4: Run the whole client suite**

Run: `pnpm --filter @pm/client test`
Expected: all pass (≈100 tests, several minutes because of testcontainers).

- [ ] **Step 5: Extension controller — lock only when unlocked, reset sync flags on reopen**

In `controller.ts`:

```ts
/** Idle or screen lock: only an open vault is locked; a pending sign-in is left alone. */
async lock(): Promise<void> {
  const store = this.#store;
  if (store?.getSnapshot().state === "unlocked") store.lock("timeout");
  await this.#effects;
}
```

and at the top of `#open()`, next to `this.#pending = null;`:

```ts
this.#syncing = null;
this.#syncedAt = Number.NEGATIVE_INFINITY;
```

In `index.ts` the idle listener keeps calling `controller.lock()` (the guard lives in the controller).

- [ ] **Step 6: Controller tests (server project)**

In `test/server/controller.test.ts` add, using the file's existing harness (`makeController`, fake storage, real server):

```ts
test("an idle lock during a pending two-factor sign-in keeps it", async () => {
  // signIn returns twoFactor; controller.lock(); twoFactor with a valid code -> { ok: true };
  // getState -> view "unlocked"
});

test("idle lock clears the parked keys from session storage", async () => {
  // sign in; expect(session.data.keys).toBeDefined(); await controller.lock();
  // expect(session.data.keys).toBeUndefined();
});

test("setServer refuses a URL with credentials", async () => {
  // handle({ type: "setServer", url: "https://user:pw@example.com" }) -> { ok:false, error:"invalid_server" }
});

test("a worker restart with parked keys sets the idle interval again", async () => {
  // sign in on controller A (ports.onUnlockedChange recorded); create controller B over the
  // same storage; expect B's recorded calls to contain [true, <lockTimeoutMinutes>]
});
```

Write each body fully with the harness's real helpers (read the top of the file first). The last test pins ruling R3.

Run: `pnpm --filter @pm/extension exec vitest run --project server`
Expected: PASS.

- [ ] **Step 7: Narrow the password-less username rule (browser test first)**

Add to `test/page/fields.test.ts`:

```ts
test("a header search box is never the username on a page without a password", () => {
  document.body.innerHTML = `
    <header role="search"><input type="text" name="q"></header>
    <search><input type="text" name="q2"></search>
    <input type="search" name="q3">
    <input type="text" name="comment">`;
  expect(findFields(document)).toEqual({ username: null, password: null });
});

test("a hinted input is the username on a page without a password", () => {
  document.body.innerHTML = `<input type="text" name="q"><input type="text" name="login">`;
  expect(findFields(document).username?.name).toBe("login");
});

test("type=email counts without hints", () => {
  document.body.innerHTML = `<input type="text" name="q"><input type="email" name="x">`;
  expect(findFields(document).username?.type).toBe("email");
});
```

Run: `pnpm --filter @pm/extension exec vitest run --project browser`
Expected: FAIL (the first visible text input is chosen today).

- [ ] **Step 8: Implement in `fields.ts`**

```ts
const USERNAME_HINTS = ["user", "login", "email"];

/** Inputs that are search boxes, never usernames. */
export function isSearchField(el: HTMLInputElement): boolean {
  return el.type === "search" || el.closest("[role=search], search") !== null;
}

function hints(el: HTMLInputElement): string {
  return `${el.name} ${el.id} ${el.placeholder}`.toLowerCase();
}

function looksLikeUsername(el: HTMLInputElement): boolean {
  if (isSearchField(el)) return false;
  const t = tokens(el);
  if (t.includes("username") || t.includes("email") || el.type === "email") return true;
  const h = hints(el);
  return USERNAME_HINTS.some((word) => h.includes(word));
}
```

Replace the password-less branch of `findFields`:

```ts
if (!password) {
  const username = inputs(doc, USERNAME_INPUTS).find(looksLikeUsername) ?? null;
  return { username, password: null };
}
```

In the with-password branch exclude search fields from both `hinted(scope)` and the preceding-candidate loop (`inputs(doc, USERNAME_INPUTS).filter((el) => !isSearchField(el))`).

Run the browser project again. Expected: PASS (old tests included).

- [ ] **Step 9: Stale Vite lock cleanup for web E2E**

Create `apps/web/e2e/clean-vite-lock.mjs`:

```js
// A hard-killed `vite preview` leaves node_modules/.vite/lock/*.json behind and the next run
// refuses to start. Remove lock files whose process is gone; leave live or unreadable ones.
import { readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";

const dir = join(process.cwd(), "node_modules", ".vite", "lock");
let names = [];
try {
  names = await readdir(dir);
} catch {
  process.exit(0);
}
for (const name of names.filter((n) => n.endsWith(".json"))) {
  const file = join(dir, name);
  try {
    const { pid } = JSON.parse(await readFile(file, "utf8"));
    if (typeof pid !== "number") continue;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") await unlink(file);
    }
  } catch {
    // unreadable lock: leave it
  }
}
```

In `apps/web/playwright.config.ts` change the preview command to
`"node e2e/clean-vite-lock.mjs && pnpm exec vite build && pnpm exec vite preview"`.

Check: `node apps/web/e2e/clean-vite-lock.mjs` (from `apps/web`) exits 0 with no lock dir.

- [ ] **Step 10: Lint, typecheck, commit**

Run: `pnpm lint && pnpm typecheck && pnpm --filter @pm/extension exec vitest run --project node --project browser`
Expected: clean, PASS.

```bash
git add packages/shared/client apps/extension apps/web
git commit -m "fix: keep a pending 2FA sign-in across idle locks; narrow password-less username; clean stale vite locks

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: `planSave` and save payload helpers in `@pm/vault`

**Files:**
- Create: `packages/shared/vault/src/save-plan.ts`
- Modify: `packages/shared/vault/src/index.ts`
- Test: `packages/shared/vault/test/save-plan.test.ts`

**Interfaces:**
- Consumes: `matchItems(pageUrl, items) → { thisSite, sameDomain, domain }` from `match.ts`; `ItemPayload`, `UriMatch` from `payload.ts`.
- Produces:

```ts
export type SavePlan =
  | { kind: "none" }
  | { kind: "save" }
  | { kind: "update"; id: string }
  | { kind: "draft"; id: string };

export function planSave(input: {
  pageUrl: string;
  username: string | null;
  password: string;
  items: { id: string; payload: ItemPayload }[];
  draft: { id: string; password: string } | null;
}): SavePlan;

/** Scheme, host, port and path of the page; no query or fragment. Null for non-http(s). */
export function saveUri(pageUrl: string): string | null;

export function newLoginPayload(input: {
  name: string;
  pageUrl: string;
  username: string | null;
  password: string;
  match: "domain" | "host";
}): Extract<ItemPayload, { type: "login" }>;

export function sameUsername(a: string | null | undefined, b: string | null | undefined): boolean;
```

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, test } from "vitest";
import type { ItemPayload } from "../src/payload";
import { newLoginPayload, planSave, sameUsername, saveUri } from "../src/save-plan";

function login(id: string, uri: string, username: string, password: string, match: "domain" | "host" = "domain") {
  const payload: ItemPayload = {
    schemaVersion: 1, type: "login", name: id, favorite: false,
    login: { username, password, uris: [{ uri, match }] }, passwordHistory: [],
  };
  return { id, payload };
}
const page = "https://app.site.com/login?next=/x#top";

describe("planSave", () => {
  test("same username and password -> none", () => {
    const items = [login("a", "https://app.site.com", "Alice@Site.com", "pw")];
    expect(planSave({ pageUrl: page, username: " alice@site.com ", password: "pw", items, draft: null }))
      .toEqual({ kind: "none" });
  });
  test("same username, new password -> update the first ranked", () => {
    const items = [
      login("b", "https://app.site.com", "alice", "old"),
      login("c", "https://app.site.com", "alice", "older"),
    ];
    const plan = planSave({ pageUrl: page, username: "alice", password: "new", items, draft: null });
    expect(plan.kind).toBe("update");
  });
  test("a record only on the same domain (other host) is not updated", () => {
    const items = [login("d", "https://other.site.com", "alice", "old")];
    expect(planSave({ pageUrl: page, username: "alice", password: "new", items, draft: null }))
      .toEqual({ kind: "save" });
  });
  test("no username and exactly one record on this site: other password -> update", () => {
    const items = [login("e", "https://app.site.com", "alice", "old")];
    expect(planSave({ pageUrl: page, username: null, password: "new", items, draft: null }))
      .toEqual({ kind: "update", id: "e" });
  });
  test("no username and exactly one record with the same password -> none", () => {
    const items = [login("e", "https://app.site.com", "alice", "pw")];
    expect(planSave({ pageUrl: page, username: null, password: "pw", items, draft: null }))
      .toEqual({ kind: "none" });
  });
  test("no username and two records -> save", () => {
    const items = [login("e", "https://app.site.com", "a", "1"), login("f", "https://app.site.com", "b", "2")];
    expect(planSave({ pageUrl: page, username: null, password: "3", items, draft: null }))
      .toEqual({ kind: "save" });
  });
  test("the draft's password wins over everything", () => {
    const items = [login("g", "https://app.site.com", "alice", "gen")];
    expect(planSave({ pageUrl: page, username: "alice", password: "gen", items, draft: { id: "dr", password: "gen" } }))
      .toEqual({ kind: "draft", id: "dr" });
  });
  test("passwords are compared exactly (spaces, unicode)", () => {
    const items = [login("h", "https://app.site.com", "alice", "pässwörd ")];
    expect(planSave({ pageUrl: page, username: "alice", password: "pässwörd", items, draft: null }).kind)
      .toBe("update");
  });
  test("a non-web page never saves", () => {
    expect(planSave({ pageUrl: "chrome://settings", username: "a", password: "b", items: [], draft: null }))
      .toEqual({ kind: "none" });
  });
});

describe("helpers", () => {
  test("saveUri drops query and fragment, keeps port and path", () => {
    expect(saveUri("http://site.localhost:18790/login.html?x=1#y")).toBe("http://site.localhost:18790/login.html");
    expect(saveUri("ftp://x")).toBeNull();
  });
  test("newLoginPayload", () => {
    expect(newLoginPayload({ name: "app.site.com", pageUrl: page, username: null, password: "p q", match: "host" }))
      .toEqual({
        schemaVersion: 1, type: "login", name: "app.site.com", favorite: false,
        login: { password: "p q", uris: [{ uri: "https://app.site.com/login", match: "host" }] },
        passwordHistory: [],
      });
  });
  test("sameUsername trims and folds case; empty never matches", () => {
    expect(sameUsername(" A@b.c", "a@B.c ")).toBe(true);
    expect(sameUsername("", "")).toBe(false);
    expect(sameUsername(null, "a")).toBe(false);
  });
});
```

- [ ] **Step 2: Run, expect FAIL** (module missing)

Run: `pnpm --filter @pm/vault exec vitest run test/save-plan.test.ts`

- [ ] **Step 3: Implement `save-plan.ts`**

```ts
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
}): Login {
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
```

Export from `src/index.ts`: `export * from "./save-plan";`.

- [ ] **Step 4: Run, expect PASS**; then `pnpm --filter @pm/vault test`.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/vault
git commit -m "feat(vault): planSave and save payload helpers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Messages, content-script channel and tab memory

**Files:**
- Modify: `apps/extension/src/shared/messages.ts`
- Create: `apps/extension/src/shared/content-messages.ts`
- Create: `apps/extension/src/background/tabs.ts`
- Test: `apps/extension/test/content-messages.test.ts`, `apps/extension/test/tabs.test.ts`, `apps/extension/test/messages.test.ts`

**Interfaces:**
- Produces in `messages.ts`:

```ts
export const Nonce = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const InlineKind = z.enum(["login", "newPassword", "otp", "save"]);
export type InlineKind = z.infer<typeof InlineKind>;
// added to the Request union:
z.object({ type: z.literal("inlineContext"), nonce: Nonce }),
z.object({ type: z.literal("inlineFill"), nonce: Nonce, id }),
z.object({ type: z.literal("inlineOtp"), nonce: Nonce, id }),
z.object({ type: z.literal("inlineUseGenerated"), nonce: Nonce, password: z.string().min(1).max(1000) }),
z.object({ type: z.literal("inlineSave"), nonce: Nonce, decision: z.enum(["confirm", "dismiss"]) }),
z.object({ type: z.literal("inlineClose"), nonce: Nonce }),
z.object({ type: z.literal("inlineUnlock"), nonce: Nonce }),
z.object({ type: z.literal("inlineResize"), nonce: Nonce, height: z.number().int().min(32).max(320) }),
// ErrorCode gains: "save_failed" | "conflict" | "inline_expired"
```

- Produces in `content-messages.ts`:

```ts
export const ContentRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("openInline"), kind: InlineKind }),
  z.object({
    type: z.literal("submitted"),
    username: z.string().max(1000).optional(),
    password: z.string().min(1).max(1000),
    newPassword: z.string().min(1).max(1000).optional(),
  }),
  z.object({ type: z.literal("firstStep"), username: z.string().min(1).max(1000) }),
  z.object({ type: z.literal("pendingSave") }),
]);
export type ContentRequest = z.infer<typeof ContentRequest>;
export type ToContent = { type: "closeInline" } | { type: "resizeInline"; height: number };
export type ContentSender = { tabId: number; frameId: number; documentId: string; url: string; origin: string };
export function contentSender(
  sender: chrome.runtime.MessageSender,
  extensionId: string,
  extensionOrigin: string,
): ContentSender | null;
```

`contentSender` returns non-null only if `sender.id === extensionId`, `sender.tab?.id` is a number, `sender.frameId` is a number, `sender.documentId` is a string, `sender.url` parses as `http:`/`https:` and does not start with `extensionOrigin`. `origin` is `new URL(sender.url).origin` (prefer `sender.origin` when it is a string and equals it).

- Produces in `tabs.ts`:

```ts
export type InlineSession = {
  nonce: string; tabId: number; frameId: number; documentId: string;
  origin: string; url: string; kind: InlineKind; createdAt: number;
};
export type PendingSave =
  | { blocked: false; url: string; username: string | null; password: string; at: number }
  | { blocked: "locked" | "offline"; at: number };
export type Draft = { id: string; password: string; site: string; at: number };

export class TabMemory {
  constructor(deps: { now(): number; nonce(): string });
  openSession(s: Omit<InlineSession, "nonce" | "createdAt">): { session: InlineSession; replaced: InlineSession | null };
  session(nonce: string, senderTabId: number | undefined): InlineSession | null; // null if unknown, expired or other tab
  closeSession(nonce: string): InlineSession | null;
  setPending(tabId: number, pending: PendingSave): void;
  pending(tabId: number): PendingSave | null;          // null after 60 s
  takePending(tabId: number): PendingSave | null;      // returns and removes
  setFirstStep(tabId: number, site: string, username: string): void;
  firstStep(tabId: number, site: string): string | null; // 10 min, same site only
  setLastFilled(tabId: number, id: string): void;
  lastFilled(tabId: number): string | null;            // 5 min
  setDraft(tabId: number, draft: Omit<Draft, "at">): void;
  draft(tabId: number): Draft | null;                  // 1 h
  forgetTab(tabId: number): InlineSession[];           // tab closed; returns its sessions
  clear(): InlineSession[];                            // lock / sign-out; returns all sessions
}
export function randomNonce(): string; // 16 bytes, base64url, no padding
```

`session()` also rejects sessions older than 10 min (and deletes them). `openSession` replaces an existing session with the same `(tabId, frameId)` and returns it as `replaced`. A session for kind `save` is allowed only for `frameId === 0` — `openSession` throws `Error("save outside top frame")` otherwise (the controller never calls it that way; the throw guards the invariant).

- [ ] **Step 1: Failing tests for `contentSender` and the schemas** (`test/content-messages.test.ts`)

```ts
const ext = "abcdefghijklmnopabcdefghijklmnop";
const origin = `chrome-extension://${ext}/`;
const ok = { id: ext, tab: { id: 7 } as chrome.tabs.Tab, frameId: 0, documentId: "D1", url: "https://a.site.com/x" };

test("a content script on a web page is accepted", () => {
  expect(contentSender(ok, ext, origin)).toEqual({ tabId: 7, frameId: 0, documentId: "D1", url: "https://a.site.com/x", origin: "https://a.site.com" });
});
test.each([
  ["other extension", { ...ok, id: "x" }],
  ["no tab", { ...ok, tab: undefined }],
  ["no frameId", { ...ok, frameId: undefined }],
  ["no documentId", { ...ok, documentId: undefined }],
  ["extension page", { ...ok, url: `${origin}inline.html` }],
  ["file url", { ...ok, url: "file:///c:/x.html" }],
])("rejects %s", (_, sender) => {
  expect(contentSender(sender as chrome.runtime.MessageSender, ext, origin)).toBeNull();
});
test("submitted rejects an empty or oversized password", () => {
  expect(ContentRequest.safeParse({ type: "submitted", password: "" }).success).toBe(false);
  expect(ContentRequest.safeParse({ type: "submitted", password: "x".repeat(1001) }).success).toBe(false);
});
```

Add to `test/messages.test.ts`: `inlineFill` with a 21-char nonce fails; with a 22-char base64url nonce passes.

- [ ] **Step 2: Failing tests for `TabMemory`** (`test/tabs.test.ts`)

Use a manual clock `let now = 0` and a counter nonce `() => "n".repeat(21) + (seq++ % 10)`.

Cover, one `test` each:
- `openSession` returns a session; `session(nonce, sameTab)` finds it; `session(nonce, otherTab)` is null;
- a second `openSession` for the same `(tabId, frameId)` returns the first as `replaced`, and the first nonce is then unknown;
- sessions for different frames of the same tab coexist;
- `session()` is null after 10 min + 1 ms;
- `openSession({ kind: "save", frameId: 3 })` throws;
- `pending` null after 60 s + 1 ms; `takePending` removes it;
- first step: same site within 10 min returns the username; other site returns null; after 10 min null;
- `lastFilled` expires after 5 min; `draft` after 1 h;
- **two tabs isolated** (Review Focus 2): pending/firstStep/draft/lastFilled set on tab 1 are null on tab 2;
- `forgetTab(1)` returns tab 1's sessions and clears all its memory, tab 2 untouched;
- `clear()` returns every session and clears everything;
- `randomNonce()` matches `/^[A-Za-z0-9_-]{22}$/` and two calls differ.

- [ ] **Step 3: Run, expect FAIL**

Run: `pnpm --filter @pm/extension exec vitest run --project node test/content-messages.test.ts test/tabs.test.ts test/messages.test.ts`

- [ ] **Step 4: Implement** `messages.ts` additions, `content-messages.ts`, `tabs.ts` per the interfaces above.

`randomNonce`:

```ts
export function randomNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
```

`TabMemory` keeps `Map<string, InlineSession>` by nonce, `Map<number, PendingSave>`, `Map<number, { site; username; at }>`, `Map<number, { id; at }>`, `Map<number, Draft>`. Expiry is checked on read with the injected `now()`.

- [ ] **Step 5: Run, expect PASS**; `pnpm --filter @pm/extension typecheck`.

- [ ] **Step 6: Commit**

```bash
git add apps/extension
git commit -m "feat(extension): inline request schemas, content-script sender check, per-tab memory

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Field classification and new page functions

**Files:**
- Modify: `apps/extension/src/page/fields.ts`, `apps/extension/src/page/entry.ts`
- Test: `apps/extension/test/page/fields.test.ts`

**Interfaces:**
- Consumes: Task 1's `isSearchField`, narrowed `findFields`.
- Produces:

```ts
export type FieldKind = "username" | "password" | "newPassword" | "otp";
/** Every visible input the extension decorates, at most 20, in document order. */
export function classify(doc: Document): { el: HTMLInputElement; kind: FieldKind }[];
export function isNewPassword(el: HTMLInputElement): boolean;
export function isOtp(el: HTMLInputElement): boolean;
/** New-password inputs of the form containing `anchor` (or the document). */
export function findNewPasswordFields(doc: Document): HTMLInputElement[];
export function findOtpField(doc: Document): HTMLInputElement | null;
export function insertNewPassword(expected: { origin: string }, password: string): { filled: number };
export function insertOtp(expected: { origin: string }, code: string): { filled: boolean };
```

Rules (spec §3.1):
- `isNewPassword(el)`: `el.type === "password"` and (`autocomplete` token `new-password`, or the hint string of `name id placeholder` contains `new`, `confirm`, `register` or `signup`, or `el.form` contains 2–3 password inputs and `el` is not the one with `current-password`).
- `isOtp(el)`: not a password input; `autocomplete` token `one-time-code`; or hints contain `otp`, `totp`, `2fa`, `mfa` or `code` and `el.maxLength` is between 6 and 8.
- `findFields` ignores new-password inputs when choosing `password` unless every password input is new (then it returns the first, so stage 4a fill still works on a plain registration form).
- `classify` returns, in document order and visible only: `findFields` username and password, every new-password input, and the otp input. No duplicates, capped at 20.
- `insertNewPassword` fills every `findNewPasswordFields` input (form of the first one) with the native setter plus `input`/`change` events, after the same `location.origin === expected.origin` check as `insert`; returns how many.
- `insertOtp` fills `findOtpField` the same way.
- `entry.ts` exposes `{ scout, insert, insertNewPassword, insertOtp }` on `__pmPage`.

- [ ] **Step 1: Failing browser tests**

```ts
test("registration form: two new-password inputs, no current password", () => {
  document.body.innerHTML = `<form><input type="email" name="email">
    <input type="password" name="password" autocomplete="new-password">
    <input type="password" name="confirm"></form>`;
  expect(classify(document).map((f) => f.kind)).toEqual(["username", "newPassword", "newPassword"]);
});
test("change password: current + two new", () => {
  document.body.innerHTML = `<form><input type="password" autocomplete="current-password" name="cur">
    <input type="password" name="new1" autocomplete="new-password"><input type="password" name="new2" autocomplete="new-password"></form>`;
  expect(classify(document).map((f) => f.kind)).toEqual(["password", "newPassword", "newPassword"]);
  expect(findFields(document).password?.name).toBe("cur");
});
test("otp by autocomplete and by hint+maxlength; a long 'code' field is not otp", () => {
  document.body.innerHTML = `<input autocomplete="one-time-code" name="a"><input name="totp" maxlength="6">
    <input name="promo_code" maxlength="20">`;
  expect(classify(document).filter((f) => f.kind === "otp").map((f) => f.el.name)).toEqual(["a"]);
  expect(isOtp(document.querySelector<HTMLInputElement>("[name=totp]")!)).toBe(true);
});
test("classify caps at 20", () => {
  document.body.innerHTML = Array.from({ length: 30 }, (_, i) => `<input autocomplete="one-time-code" name="o${i}">`).join("");
  expect(classify(document).length).toBeLessThanOrEqual(20);
});
test("insertNewPassword fills both new fields and fires input events", () => {
  document.body.innerHTML = `<form><input type="password" autocomplete="new-password"><input type="password" autocomplete="new-password"></form>`;
  const seen: string[] = [];
  document.addEventListener("input", (e) => seen.push((e.target as HTMLInputElement).value), { once: false });
  expect(insertNewPassword({ origin: location.origin }, "G3n!")).toEqual({ filled: 2 });
  expect(seen).toEqual(["G3n!", "G3n!"]);
});
test("insertNewPassword refuses another origin", () => {
  document.body.innerHTML = `<input type="password" autocomplete="new-password">`;
  expect(insertNewPassword({ origin: "https://evil.example" }, "x")).toEqual({ filled: 0 });
});
test("insertOtp", () => {
  document.body.innerHTML = `<input autocomplete="one-time-code">`;
  expect(insertOtp({ origin: location.origin }, "123456")).toEqual({ filled: true });
  expect(document.querySelector("input")!.value).toBe("123456");
});
```

- [ ] **Step 2: Run, expect FAIL.** `pnpm --filter @pm/extension exec vitest run --project browser`

- [ ] **Step 3: Implement** per the rules above. Keep the file import-free (it is bundled into two IIFEs). Factor the native-setter `write(el, value)` used by `insert` into a module-level helper and reuse it.

- [ ] **Step 4: Run, expect PASS** (including the existing `fields.test.ts` cases).

- [ ] **Step 5: Commit**

```bash
git add apps/extension/src/page apps/extension/test/page
git commit -m "feat(extension): classify new-password and one-time-code fields; page insert functions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Service worker — inline sessions, save, drafts, fill targets

**Files:**
- Create: `apps/extension/src/background/save.ts`
- Modify: `apps/extension/src/background/fill.ts`, `controller.ts`, `router.ts`, `index.ts`, `errors.ts`
- Modify: `apps/extension/src/i18n/ru.ts`, `apps/extension/src/popup/errors.ts`
- Modify: `packages/shared/vault/src/match.ts` (export `siteOf`)
- Test: `apps/extension/test/save.test.ts`, `test/fill.test.ts`, `test/router.test.ts`, `test/server/inline.test.ts`

**Interfaces:**
- Consumes: `planSave`, `newLoginPayload`, `saveUri`, `sameUsername` (Task 2); `TabMemory`, `ContentRequest`, `contentSender`, `ToContent` (Task 3); `__pmPage.insertNewPassword/insertOtp` (Task 4); `VaultStore.createItem(payload, folderId)`, `updateItem(id, payload, folderId)`, `sync()`; `ConflictError`, `NetworkError`, `ApiError`, `VaultLockedError` from `@pm/client`.
- Produces:

```ts
// save.ts
export type SaveStore = Pick<VaultStore, "createItem" | "updateItem" | "sync" | "getSnapshot">;
export type SaveResult = { ok: true } | { ok: false; error: "save_failed" | "conflict" | "locked" };
export async function commitSave(
  store: SaveStore,
  pending: { url: string; username: string | null; password: string },
  draft: { id: string; password: string } | null,
): Promise<SaveResult>;
export async function createDraft(
  store: SaveStore,
  input: { url: string; username: string | null; password: string },
): Promise<{ ok: true; id: string } | { ok: false; error: "save_failed" | "locked" }>;

// fill.ts — fill gains an optional target; new functions
fill(itemId: string, tabId: number, target?: { documentId: string }): Promise<FillOutcome>;
fillGenerated(tabId: number, documentId: string, origin: string, password: string): Promise<{ ok: true } | Failure>;
fillOtp(itemId: string, tabId: number, documentId: string, origin: string): Promise<{ ok: true } | Failure>;
// FillerDeps gains: preferredUsername(tabId: number, url: string): string | null;
//                   onFilled(tabId: number, itemId: string): void;

// controller.ts
handle(request: Request, sender?: chrome.runtime.MessageSender): Promise<unknown>;
handleContent(request: ContentRequest, sender: ContentSender): Promise<unknown>;
forgetTab(tabId: number): void;
// ControllerPorts gains:
//   toContent(target: { tabId: number; frameId: number; documentId: string }, message: ToContent): void;
//   openPopup(): Promise<boolean>;
//   fill(itemId, tabId, target?) ; fillGenerated(...) ; fillOtp(...)  (wired to the filler)

// inline context reply (inlineContext)
export type InlineRow = { id: string; name: string; username: string | null };
export type InlineContext =
  | { ok: true; kind: InlineKind; state: "setup" | "signed-out" | "locked" }
  | { ok: true; kind: "login" | "newPassword"; state: "unlocked"; online: boolean; domain: string | null;
      groups: { thisSite: InlineRow[]; sameDomain: InlineRow[] } }
  | { ok: true; kind: "otp"; state: "unlocked"; codes: (InlineRow & { code: string; secondsRemaining: number })[] }
  | { ok: true; kind: "save"; state: "unlocked" | "locked" | "signed-out" | "setup";
      save: { plan: "save" | "update" | "draft"; host: string; name: string | null; username: string | null }
          | { blocked: "locked" | "offline" } | null };
```

Behaviour (spec §2–§4):

**`handleContent`**
- `openInline{kind}`: for `save`, return `{ ok: true, nonce: null }` unless `sender.frameId === 0` and `tabs.pending(tabId)` exists. Otherwise `tabs.openSession({ tabId, frameId, documentId, origin, url, kind })`; if `replaced`, `ports.toContent(replaced, { type: "closeInline" })`; return `{ ok: true, nonce }`.
- `submitted`: password used = `newPassword ?? password`. Username = trimmed `username` if non-empty, else `tabs.firstStep(tabId, site)`, else null. If the store is not unlocked → `setPending({ blocked: "locked" })`; if unlocked but `!snapshot.online` → `{ blocked: "offline" }`; else `{ blocked: false, url: sender.url, username, password }`. Return `{ ok: true }`.
- `firstStep{username}`: `tabs.setFirstStep(tabId, siteOf(sender.url), username.trim())`; `{ ok: true }`. The site is `siteOf(new URL(sender.url))`: export the existing private `function siteOf(url: URL): string` from `packages/shared/vault/src/match.ts` (no behaviour change) and use it everywhere tab memory needs a site.
- `pendingSave`: `{ ok: true, pending: tabs.pending(tabId) !== null }`.

**Inline requests** (`handle(request, sender)` for `inline*` types): `const s = tabs.session(request.nonce, sender?.tab?.id)`; if null → `failure("inline_expired")`.
- `inlineContext`: by `s.kind` and store state, build `InlineContext`. For `login`/`newPassword` rows come from `matchItems(s.url, items)`; within each group rows whose username `sameUsername` with `tabs.firstStep(s.tabId, site)` go first (stable). For `otp`: candidate rows = login items in `thisSite ∪ sameDomain` with a TOTP secret; if `tabs.lastFilled(s.tabId)` is among them and has TOTP, it alone is returned first in the list followed by the rest; codes via `totpNow(parseTotpSecret(secret), now)`. For `save`: from `tabs.pending(s.tabId)` — blocked → `{ blocked }`; else `planSave(...)` with `tabs.draft(s.tabId)`; `none` → `save: null`; else host = `new URL(pending.url).host`, `name` = the target item's name for `update`/`draft`.
- `inlineFill{id}`: `ports.fill(id, s.tabId, { documentId: s.documentId })`; on ok `tabs.closeSession(nonce)` and `ports.toContent(s, closeInline)`. Errors returned as-is (the list stays open).
- `inlineOtp{id}`: `ports.fillOtp(id, s.tabId, s.documentId, s.origin)`; on ok close as above.
- `inlineUseGenerated{password}`: requires unlocked and online (else `locked` / `server_unreachable`); `createDraft(store, { url: s.url, username: tabs.firstStep(...), password })`; on ok `tabs.setDraft(s.tabId, { id, password, site })`, then `ports.fillGenerated(s.tabId, s.documentId, s.origin, password)`; close the session on success. If the draft fails, nothing is filled.
- `inlineSave{decision}`: `dismiss` → `tabs.takePending`, close. `confirm` → pending must exist and not be blocked, else `failure("locked")`; `commitSave(store, pending, tabs.draft(...))`; on ok `takePending` and close; on error keep pending and return the error (the banner shows «Повторить»).
- `inlineClose`: `tabs.closeSession(nonce)` and `toContent(closeInline)`; `{ ok: true }`.
- `inlineUnlock`: `ports.openPopup()`; `{ ok: true, opened }`.
- `inlineResize{height}`: `ports.toContent(s, { type: "resizeInline", height })`; `{ ok: true }`. The iframe cannot tell the page its size directly (no `postMessage`), so the SW relays it.

**`commitSave`**: `plan = planSave({ pageUrl, username, password, items: liveItems, draft })`. `none` → ok. `save` → `createItem(newLoginPayload({ name: host, pageUrl, username, password, match: settings.defaultUriMatch }), null)`. `update` → item payload with `login.password = password` → `updateItem(id, next, item.folderId)` (history by the store, R2). `draft` → payload with `name = host`, `login.username = username ?? existing` → `updateItem`. On `ConflictError`: `await store.sync()`, recompute and retry once; a second `ConflictError` → `conflict`. `VaultLockedError` → `locked`. `NetworkError`, `ApiError` → `save_failed`.

**`createDraft`**: `createItem(newLoginPayload({ name: t("draft.name", { host }), ... }), null)` → `{ ok: true, id: item.id }`; errors mapped as above.

**Lock / sign-out / tab close**: on every store transition out of `unlocked` (`#mirror`), `for (const s of tabs.clear()) ports.toContent(s, closeInline)`. `forgetTab(tabId)` (from `chrome.tabs.onRemoved` in `index.ts`) calls `tabs.forgetTab` and closes its sessions.

**`fill.ts`**:
- `fill(itemId, tabId, target?)`: when `target` is given, keep only scout reports with `documentId === target.documentId` before `chooseFrame`; if none → `no_fields`. On success call `deps.onFilled(tabId, itemId)` (controller → `tabs.setLastFilled`).
- `fillGenerated`: inject `page.js` into `documentIds: [documentId]`, call `__pmPage.insertNewPassword({ origin }, password)`; `filled === 0` → `no_fields`.
- `fillOtp`: look up credentials; `frameAccepts(origin, uri)` for the item's best URI (same choice as `fill`); compute the code; inject and call `insertOtp`; `filled === false` → `no_fields`.
- `fillActiveTab`: after `matchItems`, if `deps.preferredUsername(tab.id, tab.url)` is set and `thisSite` has exactly one item whose username `sameUsername` with it, fill that one; otherwise the existing `hotkeyChoice` path.

**`router.ts`**: trusted sender → `Request` → `controller.handle(parsed, sender)`; else `contentSender(...)` non-null → `ContentRequest` → `controller.handleContent(parsed, cs)`; else `FORBIDDEN`. Schema failures → `FORBIDDEN` with `console.warn("rejected content message", type)` where `type` is the message's `type` field only if it is a short string (never values).

**`index.ts`**: `ports.toContent = (t, m) => chrome.tabs.sendMessage(t.tabId, m, { frameId: t.frameId, documentId: t.documentId }).catch(() => {})`; `ports.openPopup = () => chrome.action.openPopup().then(() => true, () => false)`; `chrome.tabs.onRemoved.addListener((id) => getReady().then((c) => c.forgetTab(id)).catch(() => {}))` at top level.

**`errors.ts`**: `ConflictError` → `"conflict"`.

**Strings** (`ru.ts`), exact text:

```ts
"draft.name": "Сгенерированный пароль · {host}",
"errors.save_failed": "Не удалось сохранить",
"errors.conflict": "Запись изменилась, обновите её в веб-хранилище",
"errors.inline_expired": "Список устарел, откройте его снова",
```

(`popup/errors.ts` maps the three new codes to these keys.)

- [ ] **Step 1: Failing unit tests for `save.ts`** (`test/save.test.ts`, node)

A fake store: `getSnapshot()` returns `{ state: "unlocked", online: true, settings: { defaultUriMatch: "domain", lockTimeoutMinutes: 15 }, items }`; `createItem`/`updateItem` record calls and resolve; configurable throws. Tests:
- `save` plan calls `createItem` with `newLoginPayload` (name = host, uri without query) and folder `null`;
- `update` keeps other fields and the folder, changes only `login.password`;
- `draft` renames to the host and sets the username;
- first `updateItem` throws `ConflictError`, second succeeds → ok, `sync` called once;
- two `ConflictError`s → `{ ok: false, error: "conflict" }`;
- `NetworkError` → `save_failed`; `VaultLockedError` → `locked`;
- `createDraft` uses `"Сгенерированный пароль · app.site.com"`; a throw → no id.

(To build a `ConflictError` in tests, construct it with a minimal `{ kind: "item", id, mine, theirs, theirsRecord }` cast and any token.)

- [ ] **Step 2: Failing unit tests for `fill.ts`** (extend `test/fill.test.ts`, which already fakes `executeScript`)
- with `target`, a better frame in another document is ignored; if the target document has no fields → `no_fields`;
- **Review Focus 3**: target `documentId: "OLD"` while scouting only returns `"NEW"` → `no_fields`, insert never called;
- `fillGenerated` injects into `documentIds: ["D"]` and passes `{ origin }` and the password;
- `fillOtp` refuses a frame whose origin does not match the item (`origin_mismatch`) and never injects the code;
- `fillActiveTab` with `preferredUsername` fills the matching one of two `thisSite` items;
- `onFilled` is called after a successful fill only.

- [ ] **Step 3: Failing router tests** (extend `test/router.test.ts`): a content-script sender with a valid `submitted` reaches `handleContent`; the same sender with `{ type: "reveal", id }` is `forbidden`; an extension page sending `submitted` is `forbidden`.

- [ ] **Step 4: Run, expect FAIL**

Run: `pnpm --filter @pm/extension exec vitest run --project node`

- [ ] **Step 5: Implement** `save.ts`, `fill.ts`, `router.ts`, `controller.ts`, `index.ts`, `errors.ts`, strings, per the behaviour above. The controller constructs `new TabMemory({ now: ports.now, nonce: randomNonce })`.

- [ ] **Step 6: Run node tests, expect PASS**

- [ ] **Step 7: Server tests** (`test/server/inline.test.ts`, real server via the existing global setup; copy the controller harness from `controller.test.ts`)
- `submitted` + `inlineSave confirm` creates an item named by host with the page URI and `defaultUriMatch`;
- update path: seeded item `alice/old`, `submitted alice/new`, confirm → item password `new`, `passwordHistory[0].password === "old"`;
- draft path: `inlineUseGenerated` (with `ports.fillGenerated` faked to `{ ok: true }`) creates «Сгенерированный пароль · host»; `submitted` with that password + confirm renames it and sets the username; exactly one item on the server;
- `inlineUseGenerated` when `fillGenerated` is never reached because `createItem` fails (stop the proxy or use a fake fetch that rejects) → error and `fillGenerated` not called;
- locked store: `submitted` then `inlineContext` for a `save` session → `{ save: { blocked: "locked" } }`; nothing created;
- `inlineContext` with a nonce from another tab → `inline_expired`;
- after `lock`, every session is gone and `toContent(closeInline)` was sent for each.

Run: `pnpm --filter @pm/extension exec vitest run --project server`
Expected: PASS.

- [ ] **Step 8: Lint, typecheck, commit**

```bash
git add apps/extension packages/shared/vault
git commit -m "feat(extension): inline sessions, save/update/draft, fill into a session document

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Content script — detection, icon, frame, submit

**Files:**
- Create: `apps/extension/src/content/index.ts`, `detect.ts`, `icon.ts`, `frame.ts`, `submit.ts`, `apps/extension/vite.content.config.ts`
- Modify: `apps/extension/package.json` (build), `apps/extension/public/manifest.json`, `apps/extension/vitest.config.ts`
- Test: `apps/extension/test/content/detect.test.ts`, `icon.test.ts`, `submit.test.ts` (browser)

**Interfaces:**
- Consumes: `classify`, `findFields`, `findNewPasswordFields`, `isSearchField` from `src/page/fields.ts`; `ContentRequest`, `ToContent` types (type-only import; the bundle must not pull Zod — import types with `import type`).
- Produces (module APIs used by `index.ts` and tests):

```ts
// detect.ts
export function watchFields(doc: Document, onChange: (fields: { el: HTMLInputElement; kind: FieldKind }[]) => void): () => void;
// MutationObserver (childList, subtree, attributes: type/autocomplete/name/id/style/class/hidden)
// debounced 100 ms, plus an initial scan; calls onChange with classify(doc).

// icon.ts
export type Overlay = { host: HTMLElement; root: ShadowRoot };
export function createOverlay(doc: Document): Overlay; // <pm-overlay> appended to documentElement, attachShadow({ mode: "closed" })
export function syncIcons(overlay: Overlay, fields: { el: HTMLInputElement; kind: FieldKind }[], onActivate: (el: HTMLInputElement, kind: FieldKind) => void): void;
// keeps a WeakMap<HTMLInputElement, HTMLElement>; removes icons of fields no longer present;
// positions each icon (16px, right edge, vertically centred) from getBoundingClientRect + scroll;
// repositions on window resize and on scroll events captured at the document (covers inner containers),
// throttled with requestAnimationFrame; hides icons whose field is not visible.

// frame.ts
export function openFrame(overlay: Overlay, place: { anchor: HTMLInputElement } | { corner: "top-right" }, nonce: string): void;
export function resizeFrame(overlay: Overlay, height: number): void; // clamps to 32..320
export function closeFrame(overlay: Overlay): void;
export function frameOpen(overlay: Overlay): boolean;

// submit.ts
export function watchSubmits(doc: Document, send: (msg: ContentRequest) => void): () => void;
```

Behaviour:
- `index.ts` (top level of `content.js`): skip when `location.protocol` is not `http:`/`https:`... except `about:blank`/`srcdoc` frames (they inherit the parent origin and `match_origin_as_fallback` delivers them). Create the overlay lazily on the first field. `watchFields` → `syncIcons`. Activation (`onActivate`, or a trusted `click` on an empty decorated field): `kind` maps to inline kind (`username`/`password` → `login`, `newPassword` → `newPassword`, `otp` → `otp`); `chrome.runtime.sendMessage({ type: "openInline", kind })`; on `{ ok: true, nonce: string }` → `openFrame(overlay, { anchor: el }, nonce)`. Programmatic `focus()` never opens anything.
- Closing: `keydown` `Escape` (trusted) on the field or anywhere in the document while the frame is open; trusted `pointerdown` outside the overlay host; the anchor field disappears or becomes invisible (`watchFields` change). The content script only removes its iframe; the session expires on the SW side.
- `chrome.runtime.onMessage` in the content script: accept only `sender.id === chrome.runtime.id && !sender.tab`; `closeInline` → `closeFrame`; `resizeInline` → `resizeFrame`.
- Save banner: in the top frame only, on start and 1.5 s after each `submitted` it sends, ask `pendingSave`; if `pending` → `openInline{save}` → `openFrame(overlay, { corner: "top-right" }, nonce)` (`position: fixed`, 360×120 initially, `resizeInline` adjusts).
- `watchSubmits`: a `WeakSet` of inputs that received a trusted `input` event. Triggers (all trusted): `submit` (capture) on a form with a non-empty password input; `keydown` `Enter` in a password input; `click` on `button`, `input[type=submit]`, `[role=button]` inside a form with a non-empty password input; `pagehide` when some typed password input still has a value. Message: password input chosen like `findFields`, `newPassword` = first non-empty new-password input of that form, `username` = `findFields(...).username?.value` if non-empty. One send per 1 s (dedupe across the triggers of one submit). First step: the same triggers on a form or page **without** any password input but with a `findFields` username that has a value → `firstStep{username}`.
- Iframe styling: `border: 0; position: absolute; z-index: 2147483647; color-scheme: normal; background: transparent`; `width = max(field width, 280)`, top = field bottom + 2 px; `allow` attribute not set; `src = chrome.runtime.getURL("inline.html") + "#" + nonce`.
- The icon is an inline SVG in the shadow root; clicks on it use `pointerdown` with `preventDefault()` so the page field keeps focus.

**Build:** a second IIFE config, `vite.content.config.ts` (create), mirrors `vite.page.config.ts`:

```ts
import { defineConfig } from "vite";

/** The content script is declared in the manifest and must be one self-contained IIFE. */
export default defineConfig({
  build: {
    target: "chrome120",
    outDir: "dist",
    emptyOutDir: false,
    lib: {
      entry: "src/content/index.ts",
      formats: ["iife"],
      name: "pmContent",
      fileName: () => "content.js",
    },
  },
});
```

`package.json`: `"build": "vite build && vite build -c vite.page.config.ts && vite build -c vite.content.config.ts"`. Verify `dist/content.js` and `dist/page.js` both exist and that `content.js` contains no `zod` code (search the file for `ZodError`; it must not appear).

**Manifest** additions:

```json
"content_scripts": [
  {
    "matches": ["<all_urls>"],
    "js": ["content.js"],
    "all_frames": true,
    "match_origin_as_fallback": true,
    "run_at": "document_idle"
  }
],
"web_accessible_resources": [
  { "resources": ["inline.html"], "matches": ["<all_urls>"], "use_dynamic_url": true }
]
```

- [ ] **Step 1: Failing browser tests**

`detect.test.ts`:
- initial scan reports the login form's username and password;
- **Review Focus 1**: replace the password `<input>` node with a new one (as React does) → after the debounce the callback reports the new node, and after `syncIcons` the overlay root contains exactly 2 icons, none for the removed node;
- adding a password field later (SPA) is reported within 300 ms.

`icon.test.ts`:
- `syncIcons` does not change the field's `style`, `class` or attributes (compare `outerHTML` before/after);
- **Review Focus 4**: a field inside `<div style="overflow:auto;height:100px">` with tall content; scroll the div by 50 px; after an animation frame the icon's top moved by −50 px;
- an invisible field (`display:none`) has a hidden icon;
- the host is a `pm-overlay` element and its shadow root is not reachable (`host.shadowRoot === null`).

`submit.test.ts` (dispatching trusted events in browser mode: use `@vitest/browser` `userEvent` from `vitest/browser`, which produces trusted input):
- typing into username/password and pressing Enter sends one `submitted` with both values;
- a synthetic `form.dispatchEvent(new Event("submit"))` and a synthetic `KeyboardEvent("keydown", { key: "Enter" })` (both untrusted) send nothing. Do not use `form.requestSubmit()` for this check: Chrome marks its `submit` event as trusted;
- a registration form sends `newPassword`;
- a page without a password but with `type=email` filled and Enter → `firstStep`;
- two triggers within 1 s (click + submit) → one message.

- [ ] **Step 2: Run, expect FAIL.** Add `test/content/**` to the browser project in `vitest.config.ts` and exclude it from the node project first.

Run: `pnpm --filter @pm/extension exec vitest run --project browser`

- [ ] **Step 3: Implement** the modules, build config, manifest.

- [ ] **Step 4: Run tests, expect PASS; build**

Run: `pnpm --filter @pm/extension build` and check `ls apps/extension/dist/content.js apps/extension/dist/page.js`.

- [ ] **Step 5: Commit**

```bash
git add apps/extension
git commit -m "feat(extension): content script with field icons, inline frame host and submit detection

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: `inline.html` — dropdown, generator, codes, save banner

**Files:**
- Create: `apps/extension/inline.html`, `apps/extension/src/inline/{main.tsx,App.tsx,Dropdown.tsx,GeneratorPanel.tsx,OtpList.tsx,SaveBanner.tsx,visibility.ts}`
- Modify: `apps/extension/vite.config.ts` (input `inline: "inline.html"`), `apps/extension/src/i18n/ru.ts`, `apps/extension/vitest.config.ts`
- Test: `apps/extension/test/inline/visibility.test.ts` (browser)

**Interfaces:**
- Consumes: `send` from `src/shared/send.ts`; `InlineContext`, `InlineRow` types from `controller.ts`; `generatePassword`, `generatePassphrase`, defaults from `@pm/vault`; `@pm/ui` components; `errorMessage` from `src/popup/errors.ts`.
- Produces:

```ts
// visibility.ts
export function watchVisibility(target: Element, onChange: (visible: boolean) => void, opts?: { holdMs?: number }): () => void;
export function createClickGuard(target: Element, holdMs?: number): { allowed(): boolean; dispose(): void };
```

`createClickGuard`: `IntersectionObserver` with `{ trackVisibility: true, delay: 100, threshold: [1] }` on `document.documentElement` (cast the init to include `trackVisibility`); `allowed()` is true only if the latest entry has `isVisible === true` and it has been true continuously for ≥ `holdMs` (default 500). If `"isVisible" in IntersectionObserverEntry.prototype` is false, `allowed()` is always false and `App` shows `t("inline.unsupported")`.

Views:
- `main.tsx` reads the nonce from `location.hash.slice(1)`, renders `<App nonce>`; an empty or malformed hash renders nothing.
- `App`: on mount `send({ type: "inlineContext", nonce })`. `inline_expired` → `send({ type: "inlineClose", nonce })` and render nothing. A `ResizeObserver` on the root sends `inlineResize{nonce, height}` (Task 3/5) whenever the content height changes, clamped to 32–320. Re-fetch context when `chrome.storage.onChanged` reports a `session` change to `keys` (as popup `App.tsx` does).
- `Dropdown` (kinds `login`, `newPassword`): state `locked`/`signed-out`/`setup` → one button «Разблокировать» (`inlineUnlock`). Unlocked: group headings «Этот сайт» / «Другие на {domain}», rows `name` + `username`; clicking a row (guarded) → `inlineFill`; error text under the list. No rows → «Нет записей для этого сайта». For `newPassword`, `GeneratorPanel` above the groups.
- `GeneratorPanel`: preview, «Ещё», length field (reuse the clamp logic from `popup/Generator.tsx`; extract `clamp` into `src/shared/clamp.ts` and import it from both), «Использовать» (guarded) → `inlineUseGenerated{password}`; disabled with `t("inline.offline")` when `online === false`.
- `OtpList`: rows `name`, `username`, big code, seconds left (re-fetch context when it reaches 0); click (guarded) → `inlineOtp`.
- `SaveBanner`: `save === null` → `inlineClose`. `{ blocked }` → text `t("inline.notSavedLocked")` or `t("inline.notSavedOffline")`, button «Понятно» → `inlineSave dismiss`. Plan `save` → «Сохранить пароль для {host}?»; `update`/`draft` → «Обновить пароль для «{name}»?» (draft uses «Сохранить пароль для {host}?»). Shows the username (or «без логина») and `••••••••`. Primary button «Сохранить»/«Обновить» (guarded) → `inlineSave confirm`; error → error text + «Повторить». «Не сейчас» → `inlineSave dismiss`. A 30 s timer → `inlineSave dismiss`.
- All buttons are real `<button>`s with accessible names; `Esc` inside the iframe → `inlineClose`.

Strings (`ru.ts`), exact text:

```ts
"inline.thisSite": "Этот сайт",
"inline.sameDomain": "Другие на {domain}",
"inline.none": "Нет записей для этого сайта",
"inline.unlock": "Разблокировать",
"inline.use": "Использовать",
"inline.more": "Ещё",
"inline.offline": "Нет связи с сервером, сгенерированный пароль нельзя сохранить",
"inline.unsupported": "Откройте popup расширения",
"inline.saveNew": "Сохранить пароль для {host}?",
"inline.saveUpdate": "Обновить пароль для «{name}»?",
"inline.save": "Сохранить",
"inline.update": "Обновить",
"inline.notNow": "Не сейчас",
"inline.retry": "Повторить",
"inline.ok": "Понятно",
"inline.noUsername": "без логина",
"inline.notSavedLocked": "Пароль не сохранён: хранилище заблокировано",
"inline.notSavedOffline": "Пароль не сохранён: нет связи с сервером",
```

- [ ] **Step 1: Failing browser test for the click guard** (`test/inline/visibility.test.ts`)
- visible element: `allowed()` is false immediately, true after 600 ms;
- `document.documentElement.style.opacity = "0.5"` (v2 treats any opacity < 1 as not visible): `allowed()` false after 600 ms;
- visible → hidden → visible resets the 500 ms hold.

(Vitest browser mode runs the test page in an iframe; if `isVisible` is never true there because of the runner's own layering, open a child window with `window.open("about:blank")`, run the observer on its document, and note it in a comment.)

Run: `pnpm --filter @pm/extension exec vitest run --project browser test/inline` → FAIL.

- [ ] **Step 2: Implement** `visibility.ts`; run → PASS.

- [ ] **Step 3: Implement** `inline.html` (same shape as `popup.html`, root div, `src/inline/main.tsx`), the components, `inlineResize`, strings, `vite.config.ts` input. Body background transparent; components use `@pm/ui` tokens like the popup.

- [ ] **Step 4: Typecheck, lint, build**

Run: `pnpm --filter @pm/extension typecheck && pnpm lint && pnpm --filter @pm/extension build`
Expected: clean; `dist/inline.html` exists.

- [ ] **Step 5: Commit**

```bash
git add apps/extension
git commit -m "feat(extension): inline dropdown, generator, codes and save banner with a visibility guard

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: End-to-end tests, docs and spec deviations

**Files:**
- Modify: `apps/extension/e2e/sites.ts` (serve new pages; `PAGES` set)
- Create: `apps/extension/e2e/sites/{inline-login,step1,step2,register,change,otp,header-search,clickjack}.html`
- Modify: `apps/extension/e2e/helpers.ts` (helpers below)
- Create: `apps/extension/e2e/inline.spec.ts`, `apps/extension/e2e/save.spec.ts`
- Modify: `apps/extension/e2e/session.spec.ts`, `apps/extension/e2e/no-leaks.spec.ts`
- Modify: `README.md` (extension section), `docs/superpowers/specs/2026-11-29-extension-inline-design.md` (deviations)

**Interfaces:**
- Consumes: everything above; the existing fixtures (`test`, `worker`, `extensionId`, `consoleErrors`), helpers (`createUserWithLogin`, `configureServer`, `openPopup`, `tabIdOf`, `setProxy`, `nextTotpStepStart`).
- Produces helpers:

```ts
/** The inline iframe of `page` (frames inside the closed shadow root are still listed by Playwright). */
export async function inlineFrame(page: Page): Promise<Frame>; // waits for a frame whose url contains "/inline.html"
/** Signs in through the popup and closes it. */
export async function signInViaPopup(context: BrowserContext, extensionId: string, user: CreatedUser): Promise<void>;
/** The icon's screen position for a field (computed in the page from the field rect: right edge − 12 px, vertical centre). */
export async function clickIcon(page: Page, fieldSelector: string): Promise<void>;
/** Logins on the server for the user, decrypted in Node via a fresh VaultStore. */
export async function serverLogins(user: CreatedUser): Promise<{ name: string; username?: string; password?: string; uris: string[]; history: string[] }[]>;
```

Fixture pages (served on `http://<host>.localhost:18790/<page>`):
- `inline-login.html`: form with `email` and `password`, submit button, and a `<p id=result>` set by the page on submit; the form `preventDefault()`s and then navigates to `inline-login.html?done=1` after 100 ms (so both SPA and navigation paths run).
- `step1.html`: `type=email` + «Далее» button → navigates to `step2.html`.
- `step2.html`: only `type=password` + «Войти» → navigates to `inline-login.html?done=1`.
- `register.html`: `email`, `password` (`autocomplete=new-password`), `confirm` (`autocomplete=new-password`), submit → navigates.
- `change.html`: `current-password`, two `new-password`, submit → navigates.
- `otp.html`: `<input autocomplete="one-time-code">`.
- `header-search.html`: `<header role="search"><input name=q></header>` and no password field.
- `clickjack.html`: login form plus a button `#hide` that runs `document.querySelector("pm-overlay").style.opacity = "0"`.
- the existing `frame.html` / `form-in-frame.html` cover the cross-origin frame.

- [ ] **Step 1: `inline.spec.ts`**

1. **Icon → list → fill.** Seed `{ name: "Сайт A", username: "alice@a.test", password: "pw-A-1", uri: "http://login.a.localhost:18790" }`; sign in; open `http://login.a.localhost:18790/inline-login.html`; `clickIcon(page, "input[type=password]")`; in `inlineFrame(page)` click the row «Сайт A»; expect the email and password inputs to hold the values; the frame disappears.
2. **Programmatic focus does not open the list.** `page.evaluate(() => document.querySelector("input")!.focus())`; wait 500 ms; expect no frame with `inline.html`. Then a real `page.click("input[type=email]")` on the empty field opens it.
3. **Locked.** Lock via the popup; `clickIcon`; the frame shows a button «Разблокировать».
4. **OTP.** Seed with `totp: "JBSWY3DPEHPK3PXP"`; fill on `inline-login.html` via the list (sets last filled); open `otp.html` on the same host; `clickIcon(page, "input")`; click the row; expect a 6-digit value equal to the code computed in Node with `totpNow`.
5. **Cross-origin frame and header search.** `form-in-frame.html` on `a.localhost` with the form from `b.localhost`: the list in the frame shows no `a` records in «Этот сайт» and a fill attempt from the top-level popup leaves the frame's fields empty (existing helper path). `header-search.html` on a matched host: `pmFillActiveTab()` (worker global) leaves `q` empty.
6. **Clickjacking.** `clickjack.html`: open the list, click `#hide`, then click the row in the frame with `{ force: true }`; after 1 s the password field is still empty.
7. **Two-step.** Seed two records on `login.a.localhost` with `alice` and `bob`; on `step1.html` type `bob@a.test` and click «Далее»; on `step2.html` open the list: the first row's username is `bob@a.test`.

- [ ] **Step 2: `save.spec.ts`**

1. **Save new.** No records; sign in; on `inline-login.html` type `new@a.test` / `S4ve-me!` and submit; on the next page the banner frame shows «Сохранить пароль для login.a.localhost:18790?»; click «Сохранить»; `serverLogins(user)` contains one login named `login.a.localhost:18790` with that username/password and URI `http://login.a.localhost:18790/inline-login.html`.
2. **Update with history.** Seed `alice@a.test / old-pw`; submit `alice@a.test / new-pw`; banner «Обновить пароль для «Сайт A»?»; click «Обновить»; server: password `new-pw`, `history[0] === "old-pw"`.
3. **Generator draft → save.** On `register.html` type an email, `clickIcon` on the password field, click «Использовать»; both password inputs hold the same 20+ char value; `serverLogins` already shows «Сгенерированный пароль · login.a.localhost:18790»; submit; banner → «Сохранить»; server: one login named `login.a.localhost:18790` with the email as username.
4. **Draft survives a missed banner.** Same as 3 but close the tab before submitting; the draft is still on the server.
5. **Change password.** Seed `alice/old`; on `change.html` type `old` and two identical new passwords; submit; with no username on the page the single record is offered for update; confirm; history holds `old`.
6. **Locked.** Submit on `inline-login.html` while locked; banner text «Пароль не сохранён: хранилище заблокировано»; click «Понятно»; server unchanged.
7. **«Не сейчас».** Banner dismissed; reload the page; no banner; server unchanged.

- [ ] **Step 3: `session.spec.ts`** — **idle during 2FA.** Chrome offers no way to fire `chrome.idle.onStateChanged` from a test, so `index.ts` exposes the same handler body on the worker global, next to `pmFillActiveTab`: `pmIdleLock = async () => (await getReady()).lock()`, and the real idle listener calls the same function. Test: start a TOTP sign-in in the popup; `worker.evaluate(() => self.pmIdleLock())`; wait for `nextTotpStepStart(user.totpConfirmedAt)`; enter the code; the popup shows the vault (not «Сессия завершена»).

- [ ] **Step 4: `no-leaks.spec.ts`** — **the content script receives nothing from the vault.** Add an E2E-only recorder in the SW: `index.ts` declares `self.pmRecord: string[] | null = null`; the router pushes `JSON.stringify(reply)` of every `handleContent` reply, and `ports.toContent` pushes `JSON.stringify(message)`, whenever `self.pmRecord` is an array. These are the only two channels into the content script. Test: `worker.evaluate(() => { self.pmRecord = []; })`; run flow 1 of `inline.spec.ts` (icon → fill) and flow 1 of `save.spec.ts` (save); read `self.pmRecord`; assert the joined text contains none of: the seeded password, the item name, the seeded username, the saved password.

- [ ] **Step 5: Run E2E**

Run: `pnpm --filter @pm/extension build && pnpm --filter @pm/extension test:e2e`
Expected: all pass (10 existing + new). If the iframe fails to load, apply ruling R4 / R5 and re-run; record what was changed.

- [ ] **Step 6: Full verification**

Run: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`
Expected: all green.

- [ ] **Step 7: Docs**
- `README.md`, extension section: one paragraph on the in-page icon, saving, drafts («Сгенерированный пароль · …» items can be deleted in the web vault) and that `chrome://` pages are not supported.
- Spec: amend §2.4 (no `inlineGenerate`; add `inlineResize`), §7 (`use_dynamic_url` / `web_accessible_resources` outcome), and any other deviation the implementation needed.

- [ ] **Step 8: Commit**

```bash
git add apps/extension README.md docs/superpowers/specs/2026-11-29-extension-inline-design.md
git commit -m "test(extension): in-page UI end-to-end coverage; docs and spec deviations

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
