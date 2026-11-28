# Stage 3: Import and Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Import a LastPass CSV export, produce and re-import an encrypted `pm-export` file, and produce plaintext CSV/JSON exports. Everything happens in the browser; the server only sees ciphertext.

**Architecture:**
- Pure format code lives in `@pm/vault`: CSV parsing, duplicate detection, CSV/JSON writers, and `pm-export` seal/open.
- `@pm/client` adds an idempotent import plan and a decrypted export snapshot.
- The server gains one flag on `POST /items/batch`. When the flag is set, the server requires a recent re-authentication and logs an `import` security event in the same transaction.
- `apps/web` adds an «Импорт и экспорт» page at `/transfer`.

**Tech Stack:** TypeScript 7, pnpm 12, Vitest 5, Zod 4.6.7, libsodium via `@pm/crypto`, `papaparse`, `tldts`, React 19, React Router 8, `@pm/ui`, Playwright 1.65.1.

**Spec:** `docs/superpowers/specs/2026-11-28-import-export-design.md`. It is based on the base spec `docs/superpowers/specs/2026-11-27-password-manager-design.md`, sections 10.1–10.2.

## Global Constraints

- **Server never sees plaintext.** No CSV, JSON or plaintext payload is sent to the server. Imports go through `POST /folders` and `POST /items/batch` as ciphertext only.
- **No plaintext in browser storage.** Plaintext never reaches `localStorage`, `sessionStorage` or IndexedDB. The allowed `localStorage` keys are still `pm.session`, `pm.theme`, `pm.lastEmail` and `pm.rememberEmail`.
- **No logging of sensitive data.** Never log or serialize file contents, passwords, payloads or errors that carry them. The user sees errors only through `errorMessage` or a fixed `t()` string.
- **Import size.**
  - The limit is `MAX_BATCH_ITEMS = 5000` items per import, from `@pm/api`.
  - The import is all-or-nothing in a single batch.
  - There is no chunking.
- **Field limits.** These come from `ItemPayload` and apply as they are:
  - name: 500 characters;
  - notes: 10,000 characters;
  - username, password and TOTP: 1000 characters each;
  - URI: 2000 characters;
  - at most 50 URIs.
- **Invalid rows.** A row that violates a limit is reported, never truncated.
- **`pm-export` crypto.**
  - The key is `deriveMasterKey(password, salt, DEFAULT_KDF_PARAMS)` with a 16-byte salt (`SALT_BYTES`).
  - `encryptBlob(key, utf8(json), "pm-export:v1")` produces the ciphertext.
  - KDF params are validated with the `KdfParams` schema from `@pm/api` before Argon2 runs: `m` from 65536 to 1,048,576, `t` from 3 to 20, `p = 1`.
- **Export password rule.** Same as the master password: at least 12 characters and zxcvbn score of 3 or more, enforced through `useStrength`.
- **Re-authentication.** Import (`?import=true`) and every export (`POST /account/export-auth`) need recent re-authentication. The web client wraps both calls in `useReauth()`.
- **Offline.** Import and export are disabled when `snapshot.online === false`.
- **UI.**
  - All UI strings go through `t()`, with keys in `apps/web/src/i18n/ru.ts`. Strings quoted in this plan are verbatim.
  - The CSP rules still hold: modals only through `@pm/ui` `Dialog`/`ConfirmDialog`, no inline `<style>`, and no portals inside a `Dialog`.
  - Lists use `<ul role="list">` with `// biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver`.
- **Dependencies.**
  - New dependencies go only in `@pm/vault`: `papaparse`, `tldts` and the dev dependency `@types/papaparse`.
  - Add them with `pnpm --filter @pm/vault add --save-exact ...`.
  - Do not bypass pnpm's release-age policy. If the newest version is rejected, pin the newest accepted version.
- **Checks before every commit:** `pnpm format && pnpm lint && pnpm typecheck`.
- **E2E.**
  - Ports: API 18787, control 18788, web 4173.
  - Run one spec with `pnpm --filter @pm/web exec playwright test <spec>`.

## Review Focus

1. **A CSV exported from LastPass on Windows.** It may have CRLF line endings, a UTF-8 BOM, and quoted fields with embedded newlines and commas. Expected: these parse into exactly the right records, and line numbers in errors point at the right record. Pinned in Task 2.
2. **Pressing «Повторить» after a network drop that happened after the server committed.** Expected: no duplicate items and no duplicate folders. Pinned in Task 5 (lost-response test) and Task 6 (retry keeps the plan).
3. **A hostile or corrupted `.json` file picked as `pm-export`.** Examples are wrong JSON, a huge KDF `m`, tampered `data` or `version`, or an item that breaks the schema. Expected: it is rejected with «Файл не распознан» or «Неверный пароль или повреждённый файл». It never hangs the tab and never reaches the server. Pinned in Task 4.
4. **The vault locks while an import or export is in progress.** Expected: nothing half-written is reported as success. The page unmounts, and plaintext held in component state goes with it. Pinned in Task 5 (`VaultLockedError`) and Task 6/7 (state lives in page components under the unlocked shell).
5. **Importing the same file twice.** Expected: the second import finds every login as a duplicate, and with «Пропустить дубликаты» nothing is imported and the button is disabled. Pinned in Task 3 (`findDuplicates` against existing items) and Task 6 (E2E).

---

## File Structure

| File | Responsibility |
|---|---|
| `packages/shared/api/src/vault.ts` | Add `BatchCreateItemsQuery` |
| `apps/server/src/vault/repo.ts` | `createItems(inputs, importMeta?)`: inserts the `import` event in the same transaction |
| `apps/server/src/vault/routes.ts` | `POST /items/batch?import=true` requires reauth and passes meta |
| `packages/shared/client/src/api-client.ts` | `batchCreateItems(items, { import })` |
| `packages/shared/vault/src/transfer/html-entities.ts` | `decodeHtmlEntities` |
| `packages/shared/vault/src/transfer/types.ts` | `ImportEntry`, `ImportError`, `ImportErrorReason`, `ExportSnapshot`, `ImportFormatError`, `ExportPasswordError` |
| `packages/shared/vault/src/transfer/lastpass.ts` | `parseLastPassCsv`, `toLastPassCsv` |
| `packages/shared/vault/src/transfer/duplicates.ts` | `findDuplicates`, `registrableDomain` |
| `packages/shared/vault/src/transfer/plain-json.ts` | `toPlainJson` |
| `packages/shared/vault/src/transfer/pm-export.ts` | `sealPmExport`, `openPmExport`, `snapshotToEntries` |
| `packages/shared/vault/src/transfer/index.ts` | Re-exports, also re-exported from `src/index.ts` |
| `packages/shared/client/src/import-plan.ts` | `planImport`, `ImportPlan` |
| `packages/shared/client/src/vault-store.ts` | `exportSnapshot()`, `importEntries(plan)`, removes `importItems` |
| `apps/web/src/features/transfer/*` | Page, import flow, export forms, file helpers |
| `apps/web/e2e/transfer.spec.ts`, `apps/web/e2e/fixtures/lastpass.csv` | E2E |

---

### Task 1: Server — import flag on batch create

**Files:**
- Modify: `packages/shared/api/src/vault.ts`
- Modify: `apps/server/src/vault/repo.ts` (method `createItems`, ~lines 114-143)
- Modify: `apps/server/src/vault/routes.ts` (route `POST /items/batch`, ~line 39)
- Modify: `packages/shared/client/src/api-client.ts` (`batchCreateItems`, ~line 180)
- Test: `apps/server/test/vault.test.ts` (`describe("batch")`)

**Interfaces:**
- Produces:
  - `BatchCreateItemsQuery` (Zod, `{ import?: boolean }`).
  - `VaultRepo.createItems(inputs: NewItem[], importMeta?: RequestMeta): Promise<ItemRecord[]>`.
  - `api.batchCreateItems(items: CreateItemRequest[], opts?: { import?: boolean }): Promise<BatchCreateItemsResponse>`.

- [ ] **Step 1: Write the failing server test**

Add this to `describe("batch", ...)` in `apps/server/test/vault.test.ts`. A fresh login opens the 5-minute re-authentication window, and `t.clock.advance` closes it; import `MINUTE` from `./helpers`.

```ts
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @pm/server exec vitest run test/vault.test.ts -t "import batch"`

Expected: FAIL. `denied.statusCode` is 201, because the flag is ignored.

- [ ] **Step 3: Add the query schema**

In `packages/shared/api/src/vault.ts`, after `BatchCreateItemsRequest`:

```ts
export const BatchCreateItemsQuery = z.object({ import: z.stringbool().optional() });
```

- [ ] **Step 4: Log the event inside the insert transaction**

In `apps/server/src/vault/repo.ts`, import `securityEvents` from `../db/schema` and `type RequestMeta` from `../events`. Change `createItems` so its signature and the tail of its transaction read:

```ts
  createItems(inputs: NewItem[], importMeta?: RequestMeta): Promise<ItemRecord[]> {
    // ...existing duplicate-id check, transaction, insert and length check unchanged...
      if (rows.length !== inputs.length)
        throw errors.conflict("An item with this id already exists");
      if (importMeta) {
        await tx.insert(securityEvents).values({
          userId: this.userId,
          type: "import",
          ip: importMeta.ip,
          userAgent: importMeta.userAgent,
          createdAt: now,
        });
      }
      return rows.map(toItemRecord);
```

- [ ] **Step 5: Wire the route**

In `apps/server/src/vault/routes.ts`:
- import `BatchCreateItemsQuery` from `@pm/api`;
- import `assertRecentReauth` from `../auth/sessions`, next to `getAuth`;
- import `requestMeta` from `../events`.

Replace the batch route:

```ts
  app.post("/items/batch", { bodyLimit: 20 * 1024 * 1024 }, async (req, reply) => {
    const { import: isImport } = parse(BatchCreateItemsQuery, req.query);
    if (isImport) assertRecentReauth(req, ctx.now());
    const { items } = parse(BatchCreateItemsRequest, req.body);
    const created = await repo(req).createItems(items, isImport ? requestMeta(req) : undefined);
    const response: BatchCreateItemsResponse = { items: created };
    return reply.status(201).send(response);
  });
```

- [ ] **Step 6: Client API option**

In `packages/shared/client/src/api-client.ts`, replace `batchCreateItems`:

```ts
    batchCreateItems: (items: CreateItemRequest[], opts: { import?: boolean } = {}) =>
      request<BatchCreateItemsResponse>(
        "POST",
        opts.import ? "/items/batch?import=true" : "/items/batch",
        { body: { items } },
      ),
```

- [ ] **Step 7: Run the tests**

Run: `pnpm --filter @pm/server exec vitest run test/vault.test.ts` and `pnpm --filter @pm/client exec vitest run test/api-client.test.ts`

Expected: PASS. The existing `importItems` test still passes, because it calls `batchCreateItems(sealed)` with no options.

- [ ] **Step 8: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/api/src/vault.ts apps/server/src/vault/repo.ts apps/server/src/vault/routes.ts packages/shared/client/src/api-client.ts apps/server/test/vault.test.ts
git commit -m "feat(server): import batches require re-authentication and log an import event"
```

---

### Task 2: `@pm/vault` — LastPass CSV parsing

**Files:**
- Modify: `packages/shared/vault/package.json` (dependencies)
- Create: `packages/shared/vault/src/transfer/types.ts`
- Create: `packages/shared/vault/src/transfer/html-entities.ts`
- Create: `packages/shared/vault/src/transfer/lastpass.ts` (parse half)
- Create: `packages/shared/vault/src/transfer/index.ts`
- Modify: `packages/shared/vault/src/index.ts`
- Create: `packages/shared/vault/test/fixtures/lastpass.csv`
- Test: `packages/shared/vault/test/lastpass-parse.test.ts`

**Interfaces:**
- Consumes: `ItemPayload`, `UriMatch` from `../payload`.
- Produces:

```ts
export type ImportErrorReason = "name_too_long" | "notes_too_long" | "field_too_long" | "invalid";
export type ImportEntry = { payload: ItemPayload; folderName: string | null; line: number };
export type ImportError = { line: number; reason: ImportErrorReason };
export type ImportParseResult = { entries: ImportEntry[]; errors: ImportError[] };
export type ExportSnapshot = {
  folders: { id: string; name: string }[];
  items: { folderId: string | null; payload: ItemPayload }[];
};
export class ImportFormatError extends Error {}   // the file as a whole is not recognised
export class ExportPasswordError extends Error {} // wrong pm-export password or damaged data
export function decodeHtmlEntities(value: string): string;
export function parseLastPassCsv(
  text: string,
  opts: { defaultUriMatch: "domain" | "host"; untitledName: string },
): ImportParseResult;
```

**Line numbering.** `line` is the 1-based **record** number counted in the file, and the header is record 1. A quoted field with embedded newlines still counts as one record. Empty records (a blank line or the trailing newline) are skipped but still counted, so numbers stay stable.

- [ ] **Step 1: Add the dependencies**

Run:

```bash
pnpm --filter @pm/vault add --save-exact papaparse tldts
pnpm --filter @pm/vault add --save-exact -D @types/papaparse
```

Expected: `packages/shared/vault/package.json` lists the three packages with exact versions. If pnpm refuses a version because of the release-age policy, re-run with an explicit older version (`papaparse@<x.y.z>`). Never configure an exclusion.

- [ ] **Step 2: Write the fixture**

Create `packages/shared/vault/test/fixtures/lastpass.csv` exactly as follows. It starts with a UTF-8 BOM (`\uFEFF`) and uses CRLF line endings (`\r\n`), so write it from a script and not by hand.

```ts
// one-off generator, run with: node --input-type=module -e "<paste>"
import { writeFileSync } from "node:fs";
const rows = [
  "url,username,password,totp,extra,name,grouping,fav",
  'https://mail.example.com/login,alice,p@ss&amp;word,,"line one\r\nline two",Mail,Work\\Email,1',
  'http://sn,,,,"NoteType:Server\r\nHostname:db1",DB notes,Work,0',
  "https://bank.example.org/,bob,s3cret,JBSWY3DPEHPK3PXP,,,,0",
  ",carol,nourl,,,,,0",
  'https://shop.example.com,dave,"a,b ""quoted""",,,Shop &lt;EU&gt;,Shared-Family,0',
  "",
  "https://long.example.com,eve,x,,,LONGNAME,,0",
];
const longName = "n".repeat(501);
const text = "\uFEFF" + rows.join("\r\n").replace("LONGNAME", longName) + "\r\n";
writeFileSync("packages/shared/vault/test/fixtures/lastpass.csv", text, "utf8");
```

Commit the generated file and do not commit the generator. The records are:
1. header;
2. login with an entity and a multiline note;
3. secure note;
4. login with TOTP and an empty name;
5. login with no URL and no name;
6. login with quotes, commas and entities in the name, in a `Shared-` folder;
7. blank record;
8. login whose name is too long.

- [ ] **Step 3: Write the failing tests**

`packages/shared/vault/test/lastpass-parse.test.ts`:

```ts
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { decodeHtmlEntities, ImportFormatError, parseLastPassCsv } from "../src/index";

const fixture = readFileSync(new URL("./fixtures/lastpass.csv", import.meta.url), "utf8");
const opts = { defaultUriMatch: "domain" as const, untitledName: "Без названия" };

describe("decodeHtmlEntities", () => {
  test("decodes named and numeric entities and leaves unknown ones", () => {
    expect(decodeHtmlEntities("a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x41; &bogus;")).toBe(
      "a & b <c> \"d\" 'e' A &bogus;",
    );
  });
});

describe("parseLastPassCsv", () => {
  const result = parseLastPassCsv(fixture, opts);
  const byLine = (line: number) => result.entries.find((e) => e.line === line);

  test("maps a login with entities, a multiline note, a nested folder and favorite", () => {
    expect(byLine(2)).toEqual({
      line: 2,
      folderName: "Work/Email",
      payload: {
        schemaVersion: 1,
        type: "login",
        name: "Mail",
        favorite: true,
        notes: "line one\r\nline two",
        login: {
          username: "alice",
          password: "p@ss&word",
          uris: [{ uri: "https://mail.example.com/login", match: "domain" }],
        },
        passwordHistory: [],
      },
    });
  });

  test("maps http://sn to a secure note with extra as notes", () => {
    expect(byLine(3)).toEqual({
      line: 3,
      folderName: "Work",
      payload: {
        schemaVersion: 1,
        type: "note",
        name: "DB notes",
        favorite: false,
        notes: "NoteType:Server\r\nHostname:db1",
      },
    });
  });

  test("an empty name falls back to the URL host, then to the untitled name", () => {
    expect(byLine(4)?.payload.name).toBe("bank.example.org");
    const login4 = byLine(4)?.payload;
    expect(login4?.type === "login" && login4.login.totp).toBe("JBSWY3DPEHPK3PXP");
    expect(byLine(5)?.payload.name).toBe("Без названия");
    const login5 = byLine(5)?.payload;
    expect(login5?.type === "login" && login5.login.uris).toEqual([]);
  });

  test("handles quotes, commas, entities in the name and keeps the Shared- prefix", () => {
    const entry = byLine(6);
    expect(entry?.payload.name).toBe("Shop <EU>");
    expect(entry?.folderName).toBe("Shared-Family");
    expect(entry?.payload.type === "login" && entry.payload.login.password).toBe('a,b "quoted"');
  });

  test("reports a too-long name with its record number and does not import it", () => {
    expect(result.errors).toEqual([{ line: 8, reason: "name_too_long" }]);
    expect(byLine(8)).toBeUndefined();
    expect(result.entries.map((e) => e.line)).toEqual([2, 3, 4, 5, 6]);
  });

  test("accepts reordered and extra columns", () => {
    const text = "fav,name,extra,grouping,totp,password,username,url,extra2\n1,X,,,,pw,u,https://x.test,zz\n";
    const parsed = parseLastPassCsv(text, opts);
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries[0]?.payload).toMatchObject({ name: "X", favorite: true });
  });

  test("an empty grouping means no folder; empty optional fields are omitted", () => {
    const text = "url,username,password,totp,extra,name,grouping,fav\nhttps://x.test,,,,,X,,0\n";
    const [entry] = parseLastPassCsv(text, opts).entries;
    expect(entry?.folderName).toBeNull();
    expect(entry?.payload).toEqual({
      schemaVersion: 1,
      type: "login",
      name: "X",
      favorite: false,
      login: { uris: [{ uri: "https://x.test", match: "domain" }] },
      passwordHistory: [],
    });
  });

  test("a file without the LastPass columns is rejected as a whole", () => {
    expect(() => parseLastPassCsv("name,login\nA,b\n", opts)).toThrow(ImportFormatError);
    expect(() => parseLastPassCsv("", opts)).toThrow(ImportFormatError);
  });

  test("uses the defaultUriMatch it is given", () => {
    const text = "url,username,password,totp,extra,name,grouping,fav\nhttps://x.test,,,,,X,,0\n";
    const [entry] = parseLastPassCsv(text, { ...opts, defaultUriMatch: "host" }).entries;
    expect(entry?.payload.type === "login" && entry.payload.login.uris[0]?.match).toBe("host");
  });
});
```

- [ ] **Step 4: Run them to verify they fail**

Run: `pnpm --filter @pm/vault exec vitest run test/lastpass-parse.test.ts`

Expected: FAIL. `decodeHtmlEntities` is not exported from `../src/index`.

- [ ] **Step 5: Implement types and entities**

`packages/shared/vault/src/transfer/types.ts`:

```ts
import type { ItemPayload } from "../payload";

export type ImportErrorReason = "name_too_long" | "notes_too_long" | "field_too_long" | "invalid";
export type ImportEntry = { payload: ItemPayload; folderName: string | null; line: number };
export type ImportError = { line: number; reason: ImportErrorReason };
export type ImportParseResult = { entries: ImportEntry[]; errors: ImportError[] };
export type ExportSnapshot = {
  folders: { id: string; name: string }[];
  items: { folderId: string | null; payload: ItemPayload }[];
};

/** The file as a whole is not a recognised export. */
export class ImportFormatError extends Error {
  constructor(message = "unrecognised import file") {
    super(message);
    this.name = "ImportFormatError";
  }
}

/** Wrong pm-export password or damaged ciphertext — deliberately indistinguishable. */
export class ExportPasswordError extends Error {
  constructor() {
    super("wrong export password or damaged file");
    this.name = "ExportPasswordError";
  }
}
```

`packages/shared/vault/src/transfer/html-entities.ts`:

```ts
const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

/** Decodes the HTML entities LastPass writes into CSV values; unknown entities are kept. */
export function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === "#") {
      const code =
        body[1] === "x" || body[1] === "X"
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED[body.toLowerCase()] ?? match;
  });
}
```

- [ ] **Step 6: Implement the parser**

`packages/shared/vault/src/transfer/lastpass.ts`:

```ts
import Papa from "papaparse";
import { ItemPayload } from "../payload";
import { decodeHtmlEntities } from "./html-entities";
import {
  type ImportEntry,
  type ImportError,
  type ImportErrorReason,
  ImportFormatError,
  type ImportParseResult,
} from "./types";

export const LASTPASS_COLUMNS = [
  "url",
  "username",
  "password",
  "totp",
  "extra",
  "name",
  "grouping",
  "fav",
] as const;
type Column = (typeof LASTPASS_COLUMNS)[number];
export const SECURE_NOTE_URL = "http://sn";

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

function reasonFor(payload: unknown): ImportErrorReason {
  const result = ItemPayload.safeParse(payload);
  if (result.success) return "invalid";
  const path = result.error.issues[0]?.path ?? [];
  const tooBig = result.error.issues[0]?.code === "too_big";
  if (tooBig && path[0] === "name") return "name_too_long";
  if (tooBig && path[0] === "notes") return "notes_too_long";
  if (tooBig) return "field_too_long";
  return "invalid";
}

function optional(value: string): string | undefined {
  return value === "" ? undefined : value;
}

export function parseLastPassCsv(
  text: string,
  opts: { defaultUriMatch: "domain" | "host"; untitledName: string },
): ImportParseResult {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: false });
  const [header, ...records] = parsed.data;
  if (!header) throw new ImportFormatError();
  const index = new Map(header.map((name, i) => [name.trim().toLowerCase(), i]));
  if (!LASTPASS_COLUMNS.every((c) => index.has(c))) throw new ImportFormatError();

  const entries: ImportEntry[] = [];
  const errors: ImportError[] = [];
  records.forEach((record, i) => {
    const line = i + 2;
    if (record.every((cell) => cell.trim() === "")) return;
    const get = (column: Column) => decodeHtmlEntities(record[index.get(column) ?? -1] ?? "");
    const url = get("url").trim();
    const extra = get("extra");
    const favorite = get("fav").trim() === "1";
    const grouping = get("grouping").trim();
    const folderName = grouping === "" ? null : grouping.split("\\").join("/");
    const name = get("name").trim() || hostOf(url) || opts.untitledName;

    const candidate =
      url === SECURE_NOTE_URL
        ? {
            schemaVersion: 1,
            type: "note",
            name,
            favorite,
            ...(extra === "" ? {} : { notes: extra }),
          }
        : {
            schemaVersion: 1,
            type: "login",
            name,
            favorite,
            ...(extra === "" ? {} : { notes: extra }),
            login: {
              ...(optional(get("username")) === undefined ? {} : { username: get("username") }),
              ...(optional(get("password")) === undefined ? {} : { password: get("password") }),
              ...(optional(get("totp").trim()) === undefined ? {} : { totp: get("totp").trim() }),
              uris: url === "" ? [] : [{ uri: url, match: opts.defaultUriMatch }],
            },
            passwordHistory: [],
          };

    const checked = ItemPayload.safeParse(candidate);
    if (checked.success) entries.push({ payload: checked.data, folderName, line });
    else errors.push({ line, reason: reasonFor(candidate) });
  });
  return { entries, errors };
}
```

`packages/shared/vault/src/transfer/index.ts`:

```ts
export * from "./html-entities";
export * from "./lastpass";
export * from "./types";
```

Append `export * from "./transfer";` to `packages/shared/vault/src/index.ts`.

- [ ] **Step 7: Run the tests**

Run: `pnpm --filter @pm/vault exec vitest run test/lastpass-parse.test.ts`

Expected: PASS. If the multiline test fails because `papaparse` normalised `\r\n` inside quoted fields, keep the parser and change the expected note to what `papaparse` actually returns. Embedded line breaks are user data, so either form is acceptable, but the test must pin the actual behaviour. Record this in the report.

- [ ] **Step 8: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/vault pnpm-lock.yaml
git commit -m "feat(vault): parse LastPass CSV exports with a per-record error report"
```

---

### Task 3: `@pm/vault` — duplicates and plaintext exports

**Files:**
- Create: `packages/shared/vault/src/transfer/duplicates.ts`
- Modify: `packages/shared/vault/src/transfer/lastpass.ts` (add `toLastPassCsv`)
- Create: `packages/shared/vault/src/transfer/plain-json.ts`
- Modify: `packages/shared/vault/src/transfer/index.ts`
- Test: `packages/shared/vault/test/transfer-export.test.ts`

**Interfaces:**
- Consumes: `ImportEntry`, `ExportSnapshot`, `parseLastPassCsv`, `LASTPASS_COLUMNS`, `SECURE_NOTE_URL` (Task 2).
- Produces:

```ts
export function registrableDomain(uri: string): string | null;
export function findDuplicates(entries: ImportEntry[], existing: ItemPayload[]): Set<number>;
export function toLastPassCsv(snapshot: ExportSnapshot): string;
export type PlainExport = {
  format: "pm-plain";
  version: 1;
  exportedAt: string;
  folders: ExportSnapshot["folders"];
  items: ExportSnapshot["items"];
};
export function toPlainJson(snapshot: ExportSnapshot, exportedAt: string): string;
```

- [ ] **Step 1: Write the failing tests**

`packages/shared/vault/test/transfer-export.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import {
  type ExportSnapshot,
  findDuplicates,
  type ImportEntry,
  type ItemPayload,
  parseLastPassCsv,
  registrableDomain,
  toLastPassCsv,
  toPlainJson,
} from "../src/index";

const login = (name: string, username: string | undefined, uri?: string): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name,
  favorite: false,
  login: {
    ...(username === undefined ? {} : { username }),
    password: "pw",
    uris: uri ? [{ uri, match: "domain" }] : [],
  },
  passwordHistory: [],
});
const note = (name: string): ItemPayload => ({
  schemaVersion: 1,
  type: "note",
  name,
  favorite: false,
  notes: "n",
});
const entry = (payload: ItemPayload, line: number): ImportEntry => ({
  payload,
  folderName: null,
  line,
});

describe("registrableDomain", () => {
  test("uses eTLD+1, and the host for IPs and localhost", () => {
    expect(registrableDomain("https://pgadmin-prod.site.com/x")).toBe("site.com");
    expect(registrableDomain("https://a.b.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("http://192.168.1.10:8080")).toBe("192.168.1.10");
    expect(registrableDomain("http://localhost:3000")).toBe("localhost");
    expect(registrableDomain("not a url")).toBeNull();
  });
});

describe("findDuplicates", () => {
  test("matches eTLD+1 and username case-insensitively against the vault and earlier rows", () => {
    const existing = [login("Old", "Alice", "https://mail.example.com")];
    const entries = [
      entry(login("A", "alice", "https://www.example.com/login"), 2), // dup of vault
      entry(login("B", "bob", "https://example.com"), 3), // new
      entry(login("C", "BOB", "https://x.example.com"), 4), // dup of row 3
      entry(login("D", undefined, "https://example.com"), 5), // no username: never a dup
      entry(login("E", "bob", undefined), 6), // no URI: never a dup
      entry(note("N"), 7),
      entry(note("N"), 8), // notes are never dups
    ];
    expect(findDuplicates(entries, existing)).toEqual(new Set([0, 2]));
  });
});

const snapshot: ExportSnapshot = {
  folders: [
    { id: "f1", name: "Work/Email" },
    { id: "f2", name: "Shared-Family" },
  ],
  items: [
    {
      folderId: "f1",
      payload: {
        ...login("Mail", "alice", "https://mail.example.com"),
        favorite: true,
        notes: 'multi\nline, "quoted"',
      },
    },
    { folderId: "f2", payload: note("Wi-Fi") },
    {
      folderId: null,
      payload: {
        schemaVersion: 1,
        type: "login",
        name: "Two URIs",
        favorite: false,
        login: {
          username: "u",
          password: "p",
          totp: "JBSWY3DPEHPK3PXP",
          uris: [
            { uri: "https://a.test", match: "host" },
            { uri: "https://b.test", match: "domain" },
          ],
        },
        passwordHistory: [{ password: "older", changedAt: "2026-01-01T00:00:00.000Z" }],
      },
    },
  ],
};

describe("toLastPassCsv", () => {
  test("round-trips through parseLastPassCsv with folders, notes, favorites and the first URI", () => {
    const csv = toLastPassCsv(snapshot);
    expect(csv.split("\r\n")[0]).toBe("url,username,password,totp,extra,name,grouping,fav");
    const parsed = parseLastPassCsv(csv, { defaultUriMatch: "domain", untitledName: "x" });
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries.map((e) => [e.payload.name, e.folderName, e.payload.favorite])).toEqual([
      ["Mail", "Work/Email", true],
      ["Wi-Fi", "Shared-Family", false],
      ["Two URIs", null, false],
    ]);
    expect(parsed.entries[0]?.payload.notes).toBe('multi\nline, "quoted"');
    expect(parsed.entries[1]?.payload.type).toBe("note");
    const two = parsed.entries[2]?.payload;
    expect(two?.type === "login" && two.login.uris.map((u) => u.uri)).toEqual(["https://a.test"]);
    expect(two?.type === "login" && two.login.totp).toBe("JBSWY3DPEHPK3PXP");
  });
});

describe("toPlainJson", () => {
  test("keeps everything, including password history and all URIs", () => {
    const json = JSON.parse(toPlainJson(snapshot, "2026-11-28T10:00:00.000Z"));
    expect(json).toEqual({
      format: "pm-plain",
      version: 1,
      exportedAt: "2026-11-28T10:00:00.000Z",
      ...snapshot,
    });
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @pm/vault exec vitest run test/transfer-export.test.ts`

Expected: FAIL. `findDuplicates` is not exported.

- [ ] **Step 3: Implement duplicates**

`packages/shared/vault/src/transfer/duplicates.ts`:

```ts
import { getDomain, parse } from "tldts";
import type { ItemPayload } from "../payload";
import type { ImportEntry } from "./types";

/** eTLD+1 of a URI; for IP addresses and single-label hosts (localhost) the host itself. */
export function registrableDomain(uri: string): string | null {
  const parsed = parse(uri);
  if (!parsed.hostname) return null;
  if (parsed.isIp) return parsed.hostname;
  return getDomain(uri) ?? parsed.hostname;
}

function keyOf(payload: ItemPayload): string | null {
  if (payload.type !== "login") return null;
  const username = payload.login.username?.trim().toLowerCase();
  const first = payload.login.uris[0]?.uri;
  if (!username || !first) return null;
  const domain = registrableDomain(first);
  return domain ? `${domain}\u0000${username}` : null;
}

/** Indexes of entries that duplicate a live vault login or an earlier entry of the same file. */
export function findDuplicates(entries: ImportEntry[], existing: ItemPayload[]): Set<number> {
  const seen = new Set<string>();
  for (const payload of existing) {
    const key = keyOf(payload);
    if (key) seen.add(key);
  }
  const duplicates = new Set<number>();
  entries.forEach((entry, i) => {
    const key = keyOf(entry.payload);
    if (!key) return;
    if (seen.has(key)) duplicates.add(i);
    else seen.add(key);
  });
  return duplicates;
}
```

`"not a url"` must return `null`. Confirm that `tldts.parse("not a url").hostname` is null or empty. If `tldts` instead returns a hostname for bare words, add a guard `if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(uri)) return null;` at the top, and note it in the report.

- [ ] **Step 4: Implement the writers**

Append to `packages/shared/vault/src/transfer/lastpass.ts`. Add `import type { ExportSnapshot } from "./types";` and add `ExportSnapshot` to the existing type import.

```ts
/** Plaintext CSV in LastPass's 8-column layout; a login keeps only its first URI. */
export function toLastPassCsv(snapshot: ExportSnapshot): string {
  const folderNames = new Map(snapshot.folders.map((f) => [f.id, f.name]));
  const rows = snapshot.items.map(({ folderId, payload }) => {
    const grouping = folderId ? (folderNames.get(folderId) ?? "").split("/").join("\\") : "";
    const base = { extra: payload.notes ?? "", name: payload.name, grouping, fav: payload.favorite ? "1" : "0" };
    if (payload.type === "note") {
      return { url: SECURE_NOTE_URL, username: "", password: "", totp: "", ...base };
    }
    return {
      url: payload.login.uris[0]?.uri ?? "",
      username: payload.login.username ?? "",
      password: payload.login.password ?? "",
      totp: payload.login.totp ?? "",
      ...base,
    };
  });
  return Papa.unparse({ fields: [...LASTPASS_COLUMNS], data: rows.map((r) => LASTPASS_COLUMNS.map((c) => r[c])) }, { newline: "\r\n" });
}
```

`packages/shared/vault/src/transfer/plain-json.ts`:

```ts
import type { ExportSnapshot } from "./types";

export type PlainExport = {
  format: "pm-plain";
  version: 1;
  exportedAt: string;
  folders: ExportSnapshot["folders"];
  items: ExportSnapshot["items"];
};

/** Plaintext JSON export: everything, including password history and every URI. */
export function toPlainJson(snapshot: ExportSnapshot, exportedAt: string): string {
  const document: PlainExport = {
    format: "pm-plain",
    version: 1,
    exportedAt,
    folders: snapshot.folders,
    items: snapshot.items,
  };
  return JSON.stringify(document, null, 2);
}
```

Add `export * from "./duplicates";` and `export * from "./plain-json";` to `transfer/index.ts`.

- [ ] **Step 5: Run the tests**

Run: `pnpm --filter @pm/vault exec vitest run test/transfer-export.test.ts test/lastpass-parse.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/vault
git commit -m "feat(vault): duplicate detection and plaintext CSV/JSON exports"
```

---

### Task 4: `@pm/vault` — encrypted `pm-export`

**Files:**
- Create: `packages/shared/vault/src/transfer/pm-export.ts`
- Modify: `packages/shared/vault/src/transfer/index.ts`
- Test: `packages/shared/vault/test/pm-export.test.ts`

**Interfaces:**
- Consumes:
  - from `@pm/crypto`: `deriveMasterKey`, `encryptBlob`, `decryptBlob`, `randomBytes`, `toBase64`, `fromBase64`, `utf8Encode`, `utf8Decode`, `wipe`, `SALT_BYTES`, `CryptoError`;
  - from `@pm/api`: `KdfParams`, `DEFAULT_KDF_PARAMS`;
  - `ExportSnapshot`, `ImportEntry`, `ImportFormatError`, `ExportPasswordError` (Task 2).
- Produces:

```ts
export function sealPmExport(snapshot: ExportSnapshot, password: string): string; // file text
export function openPmExport(text: string, password: string): ExportSnapshot;
export function snapshotToEntries(snapshot: ExportSnapshot): ImportEntry[]; // line = 1-based item index
```

- [ ] **Step 1: Write the failing tests**

`packages/shared/vault/test/pm-export.test.ts`:

```ts
import { initCrypto } from "@pm/crypto";
import { beforeAll, describe, expect, test } from "vitest";
import {
  ExportPasswordError,
  type ExportSnapshot,
  ImportFormatError,
  openPmExport,
  sealPmExport,
  snapshotToEntries,
} from "../src/index";

beforeAll(initCrypto);

const PASSWORD = "export-password-long-enough-1";
const snapshot: ExportSnapshot = {
  folders: [{ id: "f1", name: "Work" }],
  items: [
    {
      folderId: "f1",
      payload: {
        schemaVersion: 1,
        type: "login",
        name: "Mail",
        favorite: true,
        login: { username: "a", password: "p", uris: [{ uri: "https://m.test", match: "host" }] },
        passwordHistory: [{ password: "old", changedAt: "2026-01-01T00:00:00.000Z" }],
      },
    },
    { folderId: null, payload: { schemaVersion: 1, type: "note", name: "N", favorite: false } },
  ],
};

describe("pm-export", () => {
  const sealed = sealPmExport(snapshot, PASSWORD);

  test("has the documented envelope and round-trips", () => {
    const envelope = JSON.parse(sealed);
    expect(envelope).toMatchObject({
      format: "pm-export",
      version: 1,
      kdf: { params: { m: 65536, t: 3, p: 1 } },
    });
    expect(typeof envelope.kdf.salt).toBe("string");
    expect(typeof envelope.data).toBe("string");
    expect(sealed).not.toContain("Mail");
    expect(openPmExport(sealed, PASSWORD)).toEqual(snapshot);
  });

  test("a wrong password and tampered data are indistinguishable errors", () => {
    expect(() => openPmExport(sealed, "wrong-password-long-enough")).toThrow(ExportPasswordError);
    const envelope = JSON.parse(sealed);
    const bytes = Buffer.from(envelope.data, "base64");
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
    const tampered = JSON.stringify({ ...envelope, data: bytes.toString("base64") });
    expect(() => openPmExport(tampered, PASSWORD)).toThrow(ExportPasswordError);
  });

  test("format and version are part of the envelope check", () => {
    const envelope = JSON.parse(sealed);
    expect(() => openPmExport(JSON.stringify({ ...envelope, version: 2 }), PASSWORD)).toThrow(
      ImportFormatError,
    );
    expect(() => openPmExport(JSON.stringify({ ...envelope, format: "other" }), PASSWORD)).toThrow(
      ImportFormatError,
    );
  });

  test("rejects KDF parameters outside the allowed range before running Argon2", () => {
    const envelope = JSON.parse(sealed);
    const huge = { ...envelope, kdf: { ...envelope.kdf, params: { m: 4_194_304, t: 3, p: 1 } } };
    const weak = { ...envelope, kdf: { ...envelope.kdf, params: { m: 1024, t: 1, p: 1 } } };
    const started = Date.now();
    expect(() => openPmExport(JSON.stringify(huge), PASSWORD)).toThrow(ImportFormatError);
    expect(() => openPmExport(JSON.stringify(weak), PASSWORD)).toThrow(ImportFormatError);
    expect(Date.now() - started).toBeLessThan(200);
  });

  test("rejects non-JSON and a payload that breaks the item schema", () => {
    expect(() => openPmExport("not json", PASSWORD)).toThrow(ImportFormatError);
    const bad: ExportSnapshot = {
      folders: [],
      items: [{ folderId: null, payload: { ...snapshot.items[1]!.payload, name: "" } }],
    };
    expect(() => openPmExport(sealPmExport(bad, PASSWORD), PASSWORD)).toThrow(ImportFormatError);
  });

  test("snapshotToEntries resolves folder names and numbers items from 1", () => {
    expect(snapshotToEntries(snapshot).map((e) => [e.line, e.folderName, e.payload.name])).toEqual([
      [1, "Work", "Mail"],
      [2, null, "N"],
    ]);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm --filter @pm/vault exec vitest run test/pm-export.test.ts`

Expected: FAIL. `sealPmExport` is not exported.

- [ ] **Step 3: Implement**

`packages/shared/vault/src/transfer/pm-export.ts`:

```ts
import { DEFAULT_KDF_PARAMS, KdfParams } from "@pm/api";
import {
  CryptoError,
  decryptBlob,
  deriveMasterKey,
  encryptBlob,
  fromBase64,
  randomBytes,
  SALT_BYTES,
  toBase64,
  utf8Decode,
  utf8Encode,
  wipe,
} from "@pm/crypto";
import { z } from "zod";
import { ItemPayload } from "../payload";
import { type ExportSnapshot, ExportPasswordError, type ImportEntry, ImportFormatError } from "./types";

const AAD = "pm-export:v1";

const Envelope = z.object({
  format: z.literal("pm-export"),
  version: z.literal(1),
  kdf: z.object({ salt: z.string().min(1), params: KdfParams }),
  data: z.string().min(1),
});

const Snapshot = z.object({
  folders: z.array(z.object({ id: z.string().min(1).max(100), name: z.string().min(1).max(500) })),
  items: z.array(z.object({ folderId: z.string().min(1).max(100).nullable(), payload: ItemPayload })),
});

export function sealPmExport(snapshot: ExportSnapshot, password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const key = deriveMasterKey(password, salt, DEFAULT_KDF_PARAMS);
  try {
    const body = JSON.stringify({ folders: snapshot.folders, items: snapshot.items });
    const data = encryptBlob(key, utf8Encode(body), AAD);
    return JSON.stringify(
      { format: "pm-export", version: 1, kdf: { salt: toBase64(salt), params: DEFAULT_KDF_PARAMS }, data },
      null,
      2,
    );
  } finally {
    wipe(key);
  }
}

export function openPmExport(text: string, password: string): ExportSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportFormatError();
  }
  const envelope = Envelope.safeParse(raw); // KdfParams bounds are checked here, before Argon2
  if (!envelope.success) throw new ImportFormatError();
  let salt: Uint8Array;
  try {
    salt = fromBase64(envelope.data.kdf.salt);
  } catch {
    throw new ImportFormatError();
  }
  if (salt.length !== SALT_BYTES) throw new ImportFormatError();

  const key = deriveMasterKey(password, salt, envelope.data.kdf.params);
  let plaintext: string;
  try {
    plaintext = utf8Decode(decryptBlob(key, envelope.data.data, AAD));
  } catch (error) {
    if (error instanceof CryptoError) throw new ExportPasswordError();
    throw error;
  } finally {
    wipe(key);
  }

  let body: unknown;
  try {
    body = JSON.parse(plaintext);
  } catch {
    throw new ImportFormatError();
  }
  const snapshot = Snapshot.safeParse(body);
  if (!snapshot.success) throw new ImportFormatError();
  return snapshot.data;
}

/** Turns a decrypted export into import entries; `line` is the 1-based item index. */
export function snapshotToEntries(snapshot: ExportSnapshot): ImportEntry[] {
  const names = new Map(snapshot.folders.map((f) => [f.id, f.name]));
  return snapshot.items.map((item, i) => ({
    payload: item.payload,
    folderName: item.folderId ? (names.get(item.folderId) ?? null) : null,
    line: i + 1,
  }));
}
```

Add `export * from "./pm-export";` to `transfer/index.ts`.

Two cases need checking against the code:
- **Damaged blob encoding.** Check that `decryptBlob` throws `CryptoError` for a damaged blob and for a bad base64 `data`; read `packages/shared/crypto/src/aead.ts`. If bad base64 surfaces as a different error type, catch it in the same `catch` and map it to `ExportPasswordError`.
- **Damaged `kdf.salt`.** Check that `fromBase64` throws on a damaged `kdf.salt` instead of returning garbage. The `salt.length` check covers the garbage case.

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter @pm/vault exec vitest run test/pm-export.test.ts`

Expected: PASS. The KDF-bounds test finishes well under 200 ms, because Argon2 never runs for rejected params.

- [ ] **Step 5: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/vault
git commit -m "feat(vault): encrypted pm-export seal/open with bounded KDF parameters"
```

---

### Task 5: `@pm/client` — export snapshot and idempotent import

**Files:**
- Create: `packages/shared/client/src/import-plan.ts`
- Modify: `packages/shared/client/src/index.ts` (export `planImport`, `ImportPlan`)
- Modify: `packages/shared/client/src/vault-store.ts`:
  - replace `importItems` (~lines 350-367) with `importEntries`;
  - add `exportSnapshot`.
- Modify: `packages/shared/client/test/vault-store-changes.test.ts` (replace the `describe("import")` block)
- Create: `packages/shared/client/test/import-plan.test.ts`

**Interfaces:**
- Consumes: `ImportEntry`, `ExportSnapshot` from `@pm/vault`; `api.batchCreateItems(items, { import: true })` (Task 1).
- Produces:

```ts
export type ImportPlan = {
  folders: { id: string; name: string }[];                       // only folders to create
  items: { id: string; folderId: string | null; payload: ItemPayload }[];
};
export function planImport(
  entries: ImportEntry[],
  existingFolders: { id: string; name: string }[],
  nowMs: number,
): ImportPlan;
// VaultStore
exportSnapshot(): ExportSnapshot;
importEntries(plan: ImportPlan): Promise<VaultItem[]>;
```

- [ ] **Step 1: Write the failing pure test**

`packages/shared/client/test/import-plan.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { planImport } from "../src/index";

const note = (name: string) => ({
  schemaVersion: 1 as const,
  type: "note" as const,
  name,
  favorite: false,
});

describe("planImport", () => {
  test("reuses folders by exact name, creates each missing folder once, fixes ids", () => {
    const entries = [
      { payload: note("a"), folderName: "Work", line: 2 },
      { payload: note("b"), folderName: "New", line: 3 },
      { payload: note("c"), folderName: "New", line: 4 },
      { payload: note("d"), folderName: null, line: 5 },
      { payload: note("e"), folderName: "work", line: 6 }, // case differs: a different folder
    ];
    const plan = planImport(entries, [{ id: "existing-work", name: "Work" }], Date.now());
    expect(plan.folders.map((f) => f.name)).toEqual(["New", "work"]);
    const newId = plan.folders[0]?.id;
    expect(plan.items.map((i) => i.folderId)).toEqual([
      "existing-work",
      newId,
      newId,
      null,
      plan.folders[1]?.id,
    ]);
    expect(new Set(plan.items.map((i) => i.id)).size).toBe(5);
  });
});
```

- [ ] **Step 2: Rewrite the integration tests (failing)**

In `packages/shared/client/test/vault-store-changes.test.ts`:
- add `NetworkError` and `planImport` to the import from `../src/index`;
- add `makeClient` to the import from `./helpers`, if it isn't there already;
- replace the whole `describe("import", ...)` block:

```ts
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
```

- [ ] **Step 3: Run them to verify they fail**

Run: `pnpm --filter @pm/client exec vitest run test/import-plan.test.ts test/vault-store-changes.test.ts -t "import|planImport|exportSnapshot"`

Expected: FAIL. `planImport` is not exported.

- [ ] **Step 4: Implement `planImport`**

`packages/shared/client/src/import-plan.ts`:

```ts
import { type ImportEntry, type ItemPayload, uuidv7 } from "@pm/vault";

export type ImportPlan = {
  /** Folders to create; existing folders are matched by exact name and not listed. */
  folders: { id: string; name: string }[];
  items: { id: string; folderId: string | null; payload: ItemPayload }[];
};

/**
 * Fixes every id up front, so retrying the same plan after an ambiguous failure can never
 * create duplicates: the server rejects an id it already has.
 */
export function planImport(
  entries: ImportEntry[],
  existingFolders: { id: string; name: string }[],
  nowMs: number,
): ImportPlan {
  const byName = new Map(existingFolders.map((f) => [f.name, f.id]));
  const folders: ImportPlan["folders"] = [];
  const folderIdFor = (name: string | null): string | null => {
    if (name === null) return null;
    let id = byName.get(name);
    if (id === undefined) {
      id = uuidv7(nowMs);
      byName.set(name, id);
      folders.push({ id, name });
    }
    return id;
  };
  const items = entries.map((entry) => ({
    id: uuidv7(nowMs),
    folderId: folderIdFor(entry.folderName),
    payload: entry.payload,
  }));
  return { folders, items };
}
```

Export it from `src/index.ts`: `export { type ImportPlan, planImport } from "./import-plan";`.

- [ ] **Step 5: Implement `exportSnapshot` and `importEntries`**

In `vault-store.ts`:
- import `isApiError` from `./errors`, if it isn't already;
- import `type ImportPlan` from `./import-plan`;
- import `type ExportSnapshot` from `@pm/vault`.

Replace `importItems` with:

```ts
  /** Live items and folders, decrypted, for an export. Plaintext: never log or store it. */
  exportSnapshot(): ExportSnapshot {
    const session = this.#requireSession();
    const folders = [...session.folders.values()]
      .filter((f) => f.deletedAt === null && f.name !== null)
      .map((f) => ({ id: f.id, name: f.name as string }));
    const items = [...session.items.values()].flatMap((item) =>
      item.deletedAt === null && item.status === "ok"
        ? [{ folderId: item.folderId, payload: item.payload }]
        : [],
    );
    return { folders, items };
  }

  /**
   * Creates the plan's folders, then all items in one batch. Safe to call again with the SAME
   * plan after any failure: ids the server already has count as done.
   */
  async importEntries(plan: ImportPlan): Promise<VaultItem[]> {
    const session = this.#requireSession();
    if (plan.items.length === 0) return [];
    if (plan.items.length > MAX_BATCH_ITEMS) {
      throw new RangeError(`at most ${MAX_BATCH_ITEMS} items can be imported at once`);
    }
    let needsSync = false;
    for (const folder of plan.folders) {
      const encryptedName = sealFolderName(session.keys.userKey, session.userId, folder.id, folder.name);
      try {
        const record = await this.#call(session, () =>
          this.api.createFolder({ id: folder.id, encryptedName }),
        );
        this.#applyFolder(session, record);
      } catch (error) {
        if (!isApiError(error, "conflict")) throw error;
        needsSync = true; // created by an earlier attempt of this plan
      }
    }
    const sealed = plan.items.map(({ id, folderId, payload }) => ({
      ...sealItem(session.keys.userKey, session.userId, id, payload),
      folderId,
    }));
    try {
      const { items } = await this.#call(session, () =>
        this.api.batchCreateItems(sealed, { import: true }),
      );
      if (this.#session !== session) throw new VaultLockedError();
      const decrypted = items.map((r) => decryptItem(session.keys, session.userId, r));
      for (const item of decrypted) session.items.set(item.id, item);
      if (needsSync) await this.#sync();
      this.#publish();
      return decrypted;
    } catch (error) {
      if (!isApiError(error, "conflict")) throw error;
      // An earlier attempt of this plan may have been committed without us hearing back.
      await this.#sync();
      if (this.#session !== session) throw new VaultLockedError();
      const found = plan.items.map((i) => session.items.get(i.id));
      if (found.some((item) => item === undefined)) throw error;
      this.#publish();
      return found as VaultItem[];
    }
  }
```

Check two assumptions against the code:
- **The item-sealing call.** `sealItem(...)` and `decryptItem(...)` must have the same call shape as in the old `importItems`. Copy that shape exactly, and the same for `sealFolderName`, which `createFolder` uses.
- **`#sync()` after the conflict.** `#sync()` replaces `session.items` on a full sync. The code reads `session.items` after `await`, which is correct. Re-reading `this.#session` guards a lock in between.

Search the repo for other callers with `grep -rn "importItems" apps packages`. There should be none outside the replaced test; remove any you find.

- [ ] **Step 6: Run the tests**

Run: `pnpm --filter @pm/client exec vitest run test/import-plan.test.ts test/vault-store-changes.test.ts`

Expected: PASS. The lost-response test exercises the conflict→sync path, and the failed-batch test exercises folder reuse on retry.

- [ ] **Step 7: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/client
git commit -m "feat(client): idempotent import plans and a decrypted export snapshot"
```

---

### Task 6: Web — the import flow

**Files:**
- Create: `apps/web/src/features/transfer/TransferPage.tsx` (page shell: heading, the import card from this task, the export card from Task 7)
- Create: `apps/web/src/features/transfer/ImportCard.tsx`
- Create: `apps/web/src/features/transfer/import-preview.ts` (pure: builds the preview from a parse result and the vault)
- Create: `apps/web/src/features/transfer/import-messages.ts` (maps `ImportErrorReason` to `MessageKey`)
- Modify: `apps/web/src/app/router.tsx` (route `/transfer` next to `/audit`)
- Modify: `apps/web/src/app/Sidebar.tsx` (link between «Аудит» and «Настройки»)
- Modify: `apps/web/src/i18n/ru.ts`
- Test: `apps/web/test/import-preview.test.ts`
- Create: `apps/web/e2e/fixtures/lastpass.csv`, `apps/web/e2e/transfer.spec.ts`

**Interfaces:**
- Consumes:
  - `parseLastPassCsv`, `openPmExport`, `snapshotToEntries`, `findDuplicates`, `ImportFormatError`, `ExportPasswordError`, `ImportEntry`, `ImportError` from `@pm/vault`;
  - `planImport`, `ImportPlan` from `@pm/client`;
  - `store.importEntries` (Task 5);
  - `useReauth`, `ReauthCancelledError` from `../settings/reauth`;
  - `useVault`, `useVaultStore`, `errorMessage`, `t`.
- Produces:
  - `TransferPage`, which Task 7 adds `<ExportCard />` to;
  - the pure helper:

```ts
export type ImportPreview = {
  entries: ImportEntry[];          // all parsed entries
  errors: ImportError[];
  duplicates: Set<number>;         // indexes into entries
  logins: number;
  notes: number;
  folderNames: string[];           // distinct, in first-seen order
  newFolderNames: string[];        // not present in the vault
};
export function buildPreview(
  parsed: { entries: ImportEntry[]; errors: ImportError[] },
  vault: { payloads: ItemPayload[]; folderNames: string[] },
): ImportPreview;
export function selectEntries(preview: ImportPreview, skipDuplicates: boolean): ImportEntry[];
```

**Strings for `ru.ts`.** These are verbatim. Keys are grouped under `transfer.*`.

| Key | Text |
|---|---|
| `nav.transfer` | Импорт и экспорт |
| `transfer.title` | Импорт и экспорт |
| `transfer.import.title` | Импорт |
| `transfer.import.source` | Источник |
| `transfer.import.source.lastpass` | LastPass (CSV) |
| `transfer.import.source.pmExport` | Экспорт этого менеджера (.json) |
| `transfer.import.file` | Файл |
| `transfer.import.exportPassword` | Пароль экспорта |
| `transfer.import.open` | Открыть |
| `transfer.import.summary` | Логинов: {logins}, заметок: {notes}, папок: {folders} (новых: {newFolders}) |
| `transfer.import.errors` | Строки с ошибками не будут импортированы |
| `transfer.import.errorLine` | Строка {line}: {reason} |
| `transfer.import.duplicates` | Найдено дубликатов: {count} |
| `transfer.import.skipDuplicates` | Пропустить дубликаты |
| `transfer.import.importAll` | Импортировать всё |
| `transfer.import.submit` | Импортировать |
| `transfer.import.nothing` | Нечего импортировать |
| `transfer.import.tooMany` | В файле больше 5000 записей — импорт за один раз невозможен |
| `transfer.import.unrecognized` | Файл не распознан. Ожидается экспорт LastPass (CSV) или файл экспорта этого менеджера |
| `transfer.import.wrongPassword` | Неверный пароль или повреждённый файл |
| `transfer.import.failed` | Ничего не импортировано |
| `transfer.import.retry` | Повторить |
| `transfer.import.done` | Импортировано записей: {count} |
| `transfer.import.deleteCsv` | Удалите CSV-файл: в нём пароли в открытом виде |
| `transfer.import.openVault` | Открыть хранилище |
| `transfer.import.again` | Импортировать ещё |
| `transfer.offline` | Нужно подключение к серверу |
| `transfer.untitled` | Без названия |
| `transfer.reason.name_too_long` | название длиннее 500 символов |
| `transfer.reason.notes_too_long` | заметка длиннее 10 000 символов |
| `transfer.reason.field_too_long` | слишком длинное поле |
| `transfer.reason.invalid` | некорректная запись |

Check how `t()` interpolates (`{name}` placeholders) in `src/i18n/t.ts` and use the same syntax.

**Behaviour contract for `ImportCard`.** The card is a state machine. Its state lives only in the component. Use a `step` union: `"choose" | "password" | "preview" | "importing" | "failed" | "done"`.

1. **`choose`**
   - A `SelectField` «Источник» with two options, plus a native `<input type="file">` labelled «Файл». Use `accept=".csv,text/csv"` for LastPass and `accept=".json,application/json"` for `pm-export`.
   - On file change, read it with `await file.text()` and keep the text in state:
     - **LastPass:** call `parseLastPassCsv(text, { defaultUriMatch: snapshot.settings.defaultUriMatch, untitledName: t("transfer.untitled") })`, then `buildPreview`, then go to `preview`.
     - **pm-export:** go to `password`.
   - `ImportFormatError` shows `transfer.import.unrecognized` (`role="alert"`) and stays on `choose`.
2. **`password`**
   - A `PasswordField` «Пароль экспорта» and a «Открыть» submit button.
   - Submit calls `openPmExport(text, password)`, then `snapshotToEntries`, then `buildPreview`, then `preview`.
   - `ExportPasswordError` shows `transfer.import.wrongPassword` and clears the field.
   - `ImportFormatError` shows `transfer.import.unrecognized`.
   - Clear the password from state immediately after the attempt, whether it succeeds or fails.
   - Argon2 blocks the main thread for about 1 s, so set `busy` and `await new Promise((r) => setTimeout(r, 0))` before calling `openPmExport`. That way the spinner renders first.
3. **`preview`**
   - The summary line, with `folders` = `folderNames.length` and `newFolders` = `newFolderNames.length`.
   - If there are errors, the `transfer.import.errors` heading and a `<ul role="list" aria-label={t("transfer.import.errors")}>` of `transfer.import.errorLine` with the reason text.
   - If duplicates > 0, the duplicates line and a radio pair «Пропустить дубликаты» (default) / «Импортировать всё». Use native radios, as `TwoFactorForm` does.
   - «Импортировать» is disabled, with the reason shown in `role="status"`, when:
     - the selection is empty (`transfer.import.nothing`);
     - the selection has more than `MAX_BATCH_ITEMS` entries (`transfer.import.tooMany`);
     - the vault is offline (`transfer.offline`).
   - On click:
     1. `const plan = planImport(selectEntries(preview, skip), liveFolders, Date.now())`, where `liveFolders` = snapshot folders with `deletedAt === null && name !== null`.
     2. Store `plan` in state.
     3. Go to `importing` and run `await reauth(() => store.importEntries(plan))`.
     4. On success, go to `done` with the count.
     5. On `ReauthCancelledError`, go back to `preview` silently.
     6. On any other error, go to `failed` with `errorMessage(e)`.
4. **`failed`**
   - Shows `transfer.import.failed` and the error message (`role="alert"`).
   - «Повторить» runs `reauth(() => store.importEntries(plan))` with the **same stored plan**. Never re-plan here.
5. **`done`**
   - `transfer.import.done`. For LastPass also `transfer.import.deleteCsv` (`role="status"`).
   - The «Открыть хранилище» button navigates to `/vault`.
   - The «Импортировать ещё» button resets to `choose` and clears text, preview and plan.
6. Picking a new file at any step discards the old text, preview and plan.

- [ ] **Step 1: Write the failing pure test**

`apps/web/test/import-preview.test.ts`:

```ts
import type { ImportEntry, ItemPayload } from "@pm/vault";
import { describe, expect, test } from "vitest";
import { buildPreview, selectEntries } from "../src/features/transfer/import-preview";

const login = (name: string, username: string): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name,
  favorite: false,
  login: { username, uris: [{ uri: "https://example.com", match: "domain" }] },
  passwordHistory: [],
});
const note: ItemPayload = { schemaVersion: 1, type: "note", name: "N", favorite: false };
const entries: ImportEntry[] = [
  { payload: login("A", "alice"), folderName: "Work", line: 2 },
  { payload: login("B", "bob"), folderName: "New", line: 3 },
  { payload: note, folderName: "New", line: 4 },
];

describe("buildPreview", () => {
  test("counts types, folders, new folders and duplicates against the vault", () => {
    const preview = buildPreview(
      { entries, errors: [{ line: 5, reason: "invalid" }] },
      { payloads: [login("Old", "ALICE")], folderNames: ["Work"] },
    );
    expect(preview).toMatchObject({ logins: 2, notes: 1, folderNames: ["Work", "New"], newFolderNames: ["New"] });
    expect(preview.duplicates).toEqual(new Set([0]));
    expect(selectEntries(preview, true).map((e) => e.line)).toEqual([3, 4]);
    expect(selectEntries(preview, false).map((e) => e.line)).toEqual([2, 3, 4]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @pm/web exec vitest run test/import-preview.test.ts`

Expected: FAIL. The module does not exist.

- [ ] **Step 3: Implement `import-preview.ts`**

```ts
import { findDuplicates, type ImportEntry, type ImportError, type ItemPayload } from "@pm/vault";

export type ImportPreview = {
  entries: ImportEntry[];
  errors: ImportError[];
  duplicates: Set<number>;
  logins: number;
  notes: number;
  folderNames: string[];
  newFolderNames: string[];
};

export function buildPreview(
  parsed: { entries: ImportEntry[]; errors: ImportError[] },
  vault: { payloads: ItemPayload[]; folderNames: string[] },
): ImportPreview {
  const folderNames = [
    ...new Set(parsed.entries.flatMap((e) => (e.folderName === null ? [] : [e.folderName]))),
  ];
  const existing = new Set(vault.folderNames);
  return {
    entries: parsed.entries,
    errors: parsed.errors,
    duplicates: findDuplicates(parsed.entries, vault.payloads),
    logins: parsed.entries.filter((e) => e.payload.type === "login").length,
    notes: parsed.entries.filter((e) => e.payload.type === "note").length,
    folderNames,
    newFolderNames: folderNames.filter((name) => !existing.has(name)),
  };
}

export function selectEntries(preview: ImportPreview, skipDuplicates: boolean): ImportEntry[] {
  return skipDuplicates
    ? preview.entries.filter((_, i) => !preview.duplicates.has(i))
    : preview.entries;
}
```

In `ImportCard`, `vault.payloads` is the payloads of live `status === "ok"` items, and `vault.folderNames` is the names of live folders.

- [ ] **Step 4: Run it to verify it passes**

Run: `pnpm --filter @pm/web exec vitest run test/import-preview.test.ts`

Expected: PASS.

- [ ] **Step 5: Write the failing E2E tests**

Copy the Task 2 fixture to `apps/web/e2e/fixtures/lastpass.csv`, or regenerate it with the same generator. It has 5 importable records and 1 error at record 8; the folders are `Work/Email`, `Work` and `Shared-Family`.

`apps/web/e2e/transfer.spec.ts`:

```ts
import { fileURLToPath } from "node:url";
import { registerUser } from "./auth-helpers";
import { expect, test } from "./helpers";

const LASTPASS_CSV = fileURLToPath(new URL("./fixtures/lastpass.csv", import.meta.url));

async function openTransfer(page: import("@playwright/test").Page) {
  await page.getByRole("link", { name: "Импорт и экспорт" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Импорт и экспорт" })).toBeVisible();
}

test("imports a LastPass CSV with a preview, then finds everything as duplicates", async ({
  page,
}) => {
  await registerUser(page);
  await openTransfer(page);
  await page.getByLabel("Файл").setInputFiles(LASTPASS_CSV);
  await expect(page.getByText("Логинов: 4, заметок: 1, папок: 3 (новых: 3)")).toBeVisible();
  await expect(page.getByText("Строка 8: название длиннее 500 символов")).toBeVisible();
  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page.getByText("Импортировано записей: 5")).toBeVisible();
  await expect(page.getByText("Удалите CSV-файл: в нём пароли в открытом виде")).toBeVisible();

  await page.getByRole("button", { name: "Открыть хранилище" }).click();
  await expect(page.getByRole("link", { name: /^Mail/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Work/Email" })).toBeVisible();

  await openTransfer(page);
  await page.getByLabel("Файл").setInputFiles(LASTPASS_CSV);
  await expect(page.getByText("Найдено дубликатов: 3")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Пропустить дубликаты" })).toBeChecked();
  // the secure note is not deduplicated, so one record remains importable
  await page.getByRole("radio", { name: "Импортировать всё" }).check();
  await expect(page.getByRole("button", { name: "Импортировать" })).toBeEnabled();
});
```

The fixture has 4 logins. The ones on records 2, 4 and 6 have both a URI and a username, so a re-import finds exactly those 3 as duplicates. The login on record 5 has no URL, and notes are never deduplicated. Check the sidebar folder link text in `Sidebar.tsx`; if it is not `Work/Email`, adjust the locator.

- [ ] **Step 6: Run the E2E to verify it fails**

Run: `pnpm --filter @pm/web exec playwright test transfer.spec.ts`

Expected: FAIL. There is no «Импорт и экспорт» link.

- [ ] **Step 7: Implement the route, sidebar link, strings, `TransferPage` and `ImportCard`**

- **Router.** Add `{ path: "/transfer", element: <TransferPage /> }` next to `/audit`.
- **Sidebar.** Add `<NavLink to="/transfer" className={LINK}>{t("nav.transfer")}</NavLink>` between the audit and settings links.
- **`TransferPage`.**
  - An `<h1>` reading `t("transfer.title")`, then `<section aria-labelledby>` with an `<h2>` per card. Follow the `AuditPage` layout classes.
  - Render `<ImportCard />` for now. Task 7 adds `<ExportCard />` below it.
- **`ImportCard`.** Implement it per the behaviour contract above, using `@pm/ui` `SelectField`, `PasswordField`, `Button` and `Banner`.
  - The file input is a plain `<input type="file">` with a `<label htmlFor>` «Файл», styled with `CONTROL_CLASS`.
  - Reset `event.target.value = ""` after reading, so choosing the same file again fires `change`.

- [ ] **Step 8: Run all tests**

Run: `pnpm --filter @pm/web exec vitest run` then `pnpm --filter @pm/web exec playwright test transfer.spec.ts`

Expected: PASS.

- [ ] **Step 9: Commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/web
git commit -m "feat(web): import LastPass CSV and pm-export files with a preview"
```

---

### Task 7: Web — exports, end-to-end round trip, docs

**Files:**
- Create: `apps/web/src/features/transfer/ExportCard.tsx`
- Create: `apps/web/src/features/transfer/download.ts`
- Modify: `apps/web/src/features/transfer/TransferPage.tsx` (render `<ExportCard />`)
- Modify: `apps/web/src/features/settings/RecoveryCodesDialog.tsx` (use the shared `download` helper)
- Modify: `apps/web/src/i18n/ru.ts`
- Modify: `apps/web/e2e/transfer.spec.ts`, `apps/web/e2e/no-leaks.spec.ts`
- Modify: `README.md` (one line in the feature list about import and export)
- Test: `apps/web/test/download.test.ts`

**Interfaces:**
- Consumes:
  - `sealPmExport`, `openPmExport`, `toLastPassCsv`, `toPlainJson` from `@pm/vault`;
  - `store.exportSnapshot()` (Task 5);
  - `store.api.exportAuth()`;
  - `useReauth`;
  - `useStrength`, `StrengthMeter` from `../auth/StrengthMeter`.
- Produces:

```ts
export function exportFileName(kind: "encrypted" | "csv" | "json", now: Date): string;
// "pm-export-2026-11-28.json" | "pm-export-plain-2026-11-28.csv" | "pm-export-plain-2026-11-28.json"
// The date is the LOCAL date (the user's day), formatted YYYY-MM-DD.
export function downloadText(text: string, fileName: string, mime: string): void;
```

**Strings for `ru.ts` (verbatim):**

| Key | Text |
|---|---|
| `transfer.export.title` | Экспорт |
| `transfer.export.encrypted` | Зашифрованный экспорт |
| `transfer.export.encrypted.text` | Файл можно импортировать в этот или другой экземпляр менеджера. Без пароля экспорта его не открыть. |
| `transfer.export.password` | Пароль экспорта |
| `transfer.export.repeat` | Повторите пароль |
| `transfer.export.mismatch` | Пароли не совпадают |
| `transfer.export.download` | Скачать |
| `transfer.export.verifyFailed` | Не удалось проверить файл экспорта |
| `transfer.export.plain` | Открытый экспорт |
| `transfer.export.plain.csv` | CSV (LastPass) |
| `transfer.export.plain.json` | JSON |
| `transfer.export.plain.format` | Формат |
| `transfer.export.plain.confirmTitle` | Скачать файл без шифрования? |
| `transfer.export.plain.confirmText` | Файл будет содержать все пароли в открытом виде. Храните его в безопасном месте и удалите после использования. |
| `transfer.export.plain.confirm` | Скачать |
| `transfer.export.done` | Файл экспорта сохранён |

**Behaviour contract for `ExportCard`:**
- **Encrypted form.**
  - Fields: «Пароль экспорта» (`PasswordField`), the `StrengthMeter` from `useStrength(password, [snapshot.email])`, and «Повторите пароль».
  - «Скачать» is enabled only when length ≥ 12, `score !== null && score >= 3`, both values match, and the vault is online. A mismatch shows `transfer.export.mismatch`.
  - On submit:
    1. `await reauth(() => store.api.exportAuth())`.
    2. `const snapshot = store.exportSnapshot()`.
    3. `await new Promise((r) => setTimeout(r, 0))`, so the spinner renders before Argon2 blocks the main thread.
    4. `const text = sealPmExport(snapshot, password)`.
    5. Verify with `openPmExport(text, password)`. Compare `items.length` and `folders.length` with the snapshot. On any throw or mismatch, show `transfer.export.verifyFailed` and **do not download**.
    6. Otherwise `downloadText(text, exportFileName("encrypted", new Date()), "application/json")` and toast `transfer.export.done`.
    7. Clear both password fields in `finally`.
  - `ReauthCancelledError` is silent. Other errors go through `errorMessage`.
- **Plain export.**
  - A `SelectField` «Формат» (CSV / JSON) and «Скачать», disabled offline.
  - Clicking opens a `ConfirmDialog` with the confirm title, text and button.
  - On confirm:
    1. `await reauth(() => store.api.exportAuth())`.
    2. Take the snapshot.
    3. Build the file with `toLastPassCsv(snapshot)` (`text/csv`) or `toPlainJson(snapshot, new Date().toISOString())` (`application/json`).
    4. Download it and toast.
  - The confirm action rethrows errors, so `ConfirmDialog` keeps the dialog open and shows them. Reuse the existing `ConfirmDialog` `onConfirm` contract from `@pm/ui`.
- **`downloadText`** moves the `RecoveryCodesDialog` `download` code into `download.ts`: Blob, `<a download>`, `click()`, then `setTimeout(() => URL.revokeObjectURL(url), 0)`. `RecoveryCodesDialog` then calls `downloadText(codes.join("\n") + "\n", "recovery-codes.txt", "text/plain")`.

- [ ] **Step 1: Write the failing unit test**

`apps/web/test/download.test.ts`:

```ts
import { describe, expect, test } from "vitest";
import { exportFileName } from "../src/features/transfer/download";

describe("exportFileName", () => {
  test("uses the local calendar date", () => {
    const now = new Date(2026, 10, 28, 23, 30); // 28 Nov, 23:30 local time
    expect(exportFileName("encrypted", now)).toBe("pm-export-2026-11-28.json");
    expect(exportFileName("csv", now)).toBe("pm-export-plain-2026-11-28.csv");
    expect(exportFileName("json", now)).toBe("pm-export-plain-2026-11-28.json");
  });
});
```

- [ ] **Step 2: Write the failing E2E tests**

Append to `apps/web/e2e/transfer.spec.ts`. Add `import { readFileSync } from "node:fs";`, plus `createLogin` from `./vault-helpers` and `signOut` from `./auth-helpers`.

```ts
test("an encrypted export opens in another account; a wrong password is refused", async ({
  page,
}) => {
  await registerUser(page);
  await createLogin(page, { name: "Перенос", username: "mover", password: "moved-secret-1" });
  await openTransfer(page);
  const exportPassword = "Export-Password-Strong-2026!";
  await page.getByLabel("Пароль экспорта", { exact: true }).fill(exportPassword);
  await page.getByLabel("Повторите пароль").fill(exportPassword);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать" }).first().click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^pm-export-\d{4}-\d{2}-\d{2}\.json$/);
  const file = await download.path();
  expect(readFileSync(file, "utf8")).not.toContain("moved-secret-1");

  await signOut(page);
  await registerUser(page);
  await openTransfer(page);
  await page.getByLabel("Источник").selectOption({ label: "Экспорт этого менеджера (.json)" });
  await page.getByLabel("Файл").setInputFiles(file);
  await page.getByLabel("Пароль экспорта").fill("wrong-password-for-sure");
  await page.getByRole("button", { name: "Открыть" }).click();
  await expect(page.getByText("Неверный пароль или повреждённый файл")).toBeVisible();
  await page.getByLabel("Пароль экспорта").fill(exportPassword);
  await page.getByRole("button", { name: "Открыть" }).click();
  await expect(page.getByText("Логинов: 1, заметок: 0, папок: 0 (новых: 0)")).toBeVisible();
  await page.getByRole("button", { name: "Импортировать" }).click();
  await expect(page.getByText("Импортировано записей: 1")).toBeVisible();
  await page.getByRole("button", { name: "Открыть хранилище" }).click();
  await expect(page.getByRole("link", { name: /^Перенос/ })).toBeVisible();
});

test("a plaintext CSV export asks for confirmation and contains the records", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Открытый", username: "plain", password: "plain-secret-1" });
  await openTransfer(page);
  await page.getByLabel("Формат").selectOption({ label: "CSV (LastPass)" });
  await page.getByRole("button", { name: "Скачать" }).last().click();
  const dialog = page.getByRole("dialog", { name: "Скачать файл без шифрования?" });
  await expect(dialog).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Скачать" }).click();
  const csv = readFileSync(await (await downloadPromise).path(), "utf8");
  expect(csv.split("\r\n")[0]).toBe("url,username,password,totp,extra,name,grouping,fav");
  expect(csv).toContain("plain-secret-1");
  expect(csv).toContain("Открытый");
});
```

The two «Скачать» buttons are told apart with `.first()` and `.last()`. If the page structure makes that fragile, scope each by its section instead: `page.getByRole("region", { name: "Зашифрованный экспорт" })`. Give each section an accessible name via `aria-labelledby`.

Also extend `apps/web/e2e/no-leaks.spec.ts`. Before the storage check:
1. open «Импорт и экспорт»;
2. import `fixtures/lastpass.csv`, defining `LASTPASS_CSV` as in `transfer.spec.ts`;
3. assert `expect(value).not.toContain("p@ss&word")` inside the existing loop.

- [ ] **Step 3: Run them to verify they fail**

Run: `pnpm --filter @pm/web exec vitest run test/download.test.ts` and `pnpm --filter @pm/web exec playwright test transfer.spec.ts`

Expected: FAIL. The `download` module and the export UI are missing.

- [ ] **Step 4: Implement `download.ts`, `ExportCard`, the strings and the `RecoveryCodesDialog` refactor**

`apps/web/src/features/transfer/download.ts`:

```ts
const pad = (n: number) => String(n).padStart(2, "0");

export function exportFileName(kind: "encrypted" | "csv" | "json", now: Date): string {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (kind === "encrypted") return `pm-export-${day}.json`;
  return `pm-export-plain-${day}.${kind}`;
}

/** Saves text as a file; the object URL is revoked right after the click. */
export function downloadText(text: string, fileName: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
```

Implement `ExportCard` per the behaviour contract and render it in `TransferPage` below `ImportCard`. In the README feature list, add one line: «Импорт из LastPass (CSV), зашифрованный экспорт `pm-export` и открытый экспорт CSV/JSON — раздел «Импорт и экспорт» веб-хранилища».

- [ ] **Step 5: Run the full verification**

Run from the repo root: `pnpm format && pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`

Expected: everything passes, including all previous E2E specs and the extended `no-leaks`. Make sure nothing is left listening on 18787, 18788 or 4173.

- [ ] **Step 6: Commit**

```bash
git add apps/web README.md
git commit -m "feat(web): encrypted and plaintext exports with a verified round trip"
```
