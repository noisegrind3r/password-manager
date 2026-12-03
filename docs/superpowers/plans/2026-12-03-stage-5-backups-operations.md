# Stage 5: Backups and Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A production `docker compose` deployment (Caddy with TLS and static web, bundled server, PostgreSQL, backup container) with nightly `age`-encrypted off-site backups, weekly restore checks, a host restore/update toolkit, a CI job that proves backup → destroy → restore → decrypt, and the carry-over fixes from earlier stages.

**Architecture:** Images are built on the VPS from git. The server is bundled by esbuild into `dist/main.js` and `dist/cli.js` and runs on `node:24-alpine` without `node_modules`. Caddy serves the built SPA and proxies `/api/*`. The backup container is Alpine with POSIX `sh` scripts around `pg_dump`, `age`, `rclone` and `supercronic`. The host scripts in `deploy/` drive everything through `docker compose`, and `deploy/test/roundtrip.sh` runs the same scripts end to end in CI.

**Tech Stack:** Docker Compose v2 (`!override`, `--wait`, `env_file.required`), Caddy 2, PostgreSQL 17, Alpine 3.22 (`postgresql17-client`, `age`, `rclone`, `supercronic`, `jq`, `curl`), esbuild 0.28.2, Node 24, TypeScript 7, Vitest 5.1.2 (testcontainers), GitHub Actions, shellcheck.

**Spec:** `docs/superpowers/specs/2026-12-03-backups-operations-design.md` (with base spec `docs/superpowers/specs/2026-11-27-password-manager-design.md` §10.3, §12, §13). The rulings below amend the spec; Task 7 writes them into it.

## Global Constraints

- Containers: no root (except the stock `postgres` entrypoint), `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges:true`, `tmpfs: /tmp`, logs `json-file` `max-size: 10m`, `max-file: 3`, `restart: unless-stopped`.
- PostgreSQL publishes no port; network `internal` is `internal: true`; only `caddy` publishes ports (80, 443/tcp, 443/udp).
- Plaintext dumps and the copy of `.env` live only in the backup container's tmpfs `/work`, never on a disk or in a volume.
- Archive name `pm-<UTC YYYYMMDDTHHMMSSZ>.tar.age`; tiers `daily/`, `weekly/` (Sunday UTC), `monthly/` (1st, UTC); defaults keep 7/4/6; uploads land as `<name>.partial` and are renamed only after the size check; rotation runs only after a successful upload and only counts `pm-*.tar.age`.
- Manifest: `{"format":1,"createdAt":…,"schema":{"migrations":N,"lastHash":"…"},"counts":{"<table>":N,…}}`, counts over every base table of schema `public`.
- Ping (only if `BACKUP_PING_URL` is set): success `GET $URL`, failure `POST $URL/fail` with the last 100 log lines; a failed ping never changes the run's exit code.
- Scripts are POSIX `sh` with `set -eu` (only `deploy/test/roundtrip.sh` is bash), pass `shellcheck`, are committed with the executable bit, and log to stderr; stdout carries data only.
- `update.sh` never runs migrations after a failed backup; there is no flag to skip the backup.
- The CSP string is exactly the one in `apps/web/vite.config.ts`.
- Do not bypass pnpm `minimumReleaseAge`. The only new dependency is `esbuild@0.28.2` as a devDependency of `@pm/server`; that version is already in `pnpm-lock.yaml`.
- Never download binaries in Dockerfiles; use Alpine and Docker Hub official images only. If an Alpine package is missing, stop and report it rather than fetching a release binary.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Rulings Made While Planning

- **R1.** The corrupt-record warning computes its count in `ExportCard` from the unlocked snapshot (`snapshot.items`, already in the UI); `exportSnapshot()` and `ExportSnapshot` stay unchanged. Pinned by a unit test of the new helper `unexportableCount`. Cost if wrong: none; one less API change.
- **R2.** `pm-backup restore-env` prints the archived `.env` on stdout; the host script redirects it to `.env.restored` (mode 600). There is no writable `restore-out/` mount. `restore.sh --env-only` runs the backup image with plain `docker run` (built on the spot with `docker build`), because on a fresh VPS without `.env` compose refuses to parse the compose file.
- **R3.** Caddy binds 80/443 through the namespaced sysctl `net.ipv4.ip_unprivileged_port_start=0` instead of `cap_add: NET_BIND_SERVICE`: under `no-new-privileges` the file capability on `/usr/bin/caddy` is not honoured, and the sysctl needs no capability at all.
- **R4.** The smoke client lives at `apps/web/e2e/deploy-smoke.ts`: `@pm/web` already depends on `@pm/client`, `@pm/crypto`, `@pm/vault` and `tsx`, and `tsconfig.node.json` typechecks `e2e/`.
- **R5.** The test ping endpoint is `deploy/test/ping-server.mjs` on `node:24-alpine` (an image the build already pulls).
- **R6.** `ACME_EMAIL` is required: Caddy's `email` directive cannot take an empty value.
- **R7.** rclone settings (`RCLONE_CONFIG_*`) go into an optional `deploy/rclone.env`, loaded with `env_file` into `backup` only. Compose cannot forward a variable prefix, and loading all of `.env` would hand the server secrets to the backup environment.
- **R8.** Weekly and monthly copies are uploaded from the same local encrypted file as the daily one (same `.partial` + size check), not copied remote-to-remote: one code path, negligible extra traffic.
- **R9.** Test and operator hooks: `PM_BACKUP_DOW` / `PM_BACKUP_DOM` override the UTC day-of-week / day-of-month (`7` / `01` force weekly + verify / monthly); `PM_ENV_FILE` points the backup's `.env` mount and the host scripts at another env file; `PM_COMPOSE` replaces the `docker compose …` command in host scripts; `update.sh --no-pull` skips `git pull`. `pm-backup cron` refuses to start (exit 1) if `AGE_RECIPIENT` or `BACKUP_REMOTE` is missing or the recipient is not a valid `age` key.

## Review Focus

1. **Restore with the wrong `age` identity:** the operator gets a clear "could not decrypt" error, a non-zero exit, and no `.env.restored` and no database change. Pinned in Task 5 (roundtrip step "wrong identity").
2. **Restore prompt answered with anything but `RESTORE`:** the script exits non-zero and the database is untouched. Pinned in Task 5 (roundtrip step "declined restore").
3. **A failed backup must not shift the rotation window:** after an upload failure the tier still holds the same `KEEP` archives. Pinned in Task 4 (roundtrip: `daily` still has 2 after the failing run).
4. **Misconfigured backup at install time** (empty `BACKUP_REMOTE`, malformed `AGE_RECIPIENT`): the backup container refuses to start, so `docker compose ps` shows it restarting, instead of silently failing at 03:00. Pinned in Task 4 (roundtrip: `pm-backup cron` with an invalid recipient exits 1).
5. **`init.sh` run a second time:** refuses and leaves the existing secrets intact. Overwriting would lose `TOTP_ENCRYPTION_KEY`. Pinned in Task 3 (roundtrip step "init twice").

---

## File Structure

**Carry-over (Task 1)**
- Modify `apps/extension/src/background/controller.ts`: `#saving` keyed by session nonce.
- Modify `apps/extension/test/server/inline.test.ts`: write-hold in `stubPorts`, two-banner test.
- Modify `apps/extension/src/page/fields.ts`: `CURRENT_HINT` checks name/id only.
- Modify `apps/extension/test/page/fields.test.ts`.
- Create `apps/web/src/features/transfer/unexportable.ts`: `unexportableCount(items)`.
- Create `apps/web/test/unexportable.test.ts`.
- Modify `apps/web/src/features/transfer/ExportCard.tsx` and `apps/web/src/i18n/ru.ts`.
- Modify `packages/shared/client/src/vault-store.ts`: `#adoptToken` revokes the replaced token.
- Modify `packages/shared/client/test/vault-store-final.test.ts`.

**Server bundle (Task 2)**
- Modify `apps/server/src/db/migrate.ts`: `runMigrations(db, folder)`.
- Modify `apps/server/src/cli.ts`, `apps/server/src/testing.ts`, `apps/server/test/global-setup.ts`: pass the folder.
- Create `apps/server/build.mjs`: esbuild bundle.
- Modify `apps/server/package.json`: `build` script, `esbuild` devDependency.
- Create `apps/server/test/bundle.test.ts`.

**Images and compose (Tasks 3–5)**
- Create `.dockerignore`.
- Create `deploy/server/Dockerfile`, `deploy/caddy/Dockerfile`, `deploy/caddy/Caddyfile`.
- Create `deploy/docker-compose.yml`, `deploy/.env.example`, `deploy/rclone.env.example`.
- Create `deploy/init.sh`, `deploy/update.sh`, `deploy/restore.sh`.
- Create `deploy/backup/Dockerfile`, `deploy/backup/pm-backup`, and `deploy/backup/lib.sh`, `backup.sh`, `verify.sh`, `restore.sh`.
- Create `deploy/test/compose.test.yml`, `deploy/test/ping-server.mjs`, `deploy/test/roundtrip.sh`.
- Create `apps/web/e2e/deploy-smoke.ts`.
- Modify `.gitignore`: `deploy/.env.restored`, `deploy/rclone.env`.
- Modify root `package.json`: `test:deploy`.

**CI and docs (Tasks 6–7)**
- Modify `.github/workflows/ci.yml`.
- Create `docs/operations/install.md`, `restore.md`, `update.md`.
- Modify `README.md`.
- Modify `docs/superpowers/specs/2026-12-03-backups-operations-design.md`: §10 rulings, plus a deviations section if any.

**Local tooling notes for every task**
- Run shellcheck through the official image: `docker run --rm -v "$PWD:/mnt" -w /mnt koalaman/shellcheck:stable <files>`. In Git Bash prefix the command with `MSYS_NO_PATHCONV=1`, and in PowerShell use `${PWD}`.
- Docker Desktop must be running for testcontainers suites and for the roundtrip.
- Mark scripts executable when adding them: `git add --chmod=+x <file>`.

---

### Task 1: Carry-over fixes from stages 4b, 3 and 2b

**Files:**
- Modify: `apps/extension/src/background/controller.ts:172-173, 567-581`
- Modify: `apps/extension/test/server/inline.test.ts:73-105` (stubPorts/setup), add a test after line 439
- Modify: `apps/extension/src/page/fields.ts:148-158`
- Modify: `apps/extension/test/page/fields.test.ts` (in `describe("classify and new page functions")`)
- Create: `apps/web/src/features/transfer/unexportable.ts`, `apps/web/test/unexportable.test.ts`
- Modify: `apps/web/src/features/transfer/ExportCard.tsx`, `apps/web/src/i18n/ru.ts`
- Modify: `packages/shared/client/src/vault-store.ts:178-184, 223-229`
- Modify: `packages/shared/client/test/vault-store-final.test.ts`

**Interfaces:**
- Produces: `unexportableCount(items: readonly VaultItem[]): number` (web); `VaultStore` private `#adoptToken(token: string): void`. No public API changes.

#### 1a. `#saving` keyed by banner session

- [ ] **Step 1: Let the test ports hold item writes**

In `apps/extension/test/server/inline.test.ts`, replace `stubPorts` and the `net` object in `setup`:

```ts
type Net = { failWrites: boolean; skewMs: number; hold: Promise<void> | null; held: number };

function stubPorts(env: Net) {
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const write = init?.method === "POST" && String(input).includes("/items");
      if (env.failWrites && write) throw new TypeError("Failed to fetch");
      if (env.hold && write) {
        env.held += 1;
        await env.hold;
      }
      return fetch(input, init);
    },
    // …the remaining ports unchanged…
  } satisfies ControllerPorts;
}
```

and in `setup`: `const net: Net = { failWrites: false, skewMs: 0, hold: null, held: 0 };`.

- [ ] **Step 2: Write the failing test** (after "a second confirm while the first is written does not save twice")

```ts
test("a newer banner's confirm during an older banner's write saves its own submit", async () => {
  const email = await register(env.server);
  const { c, net } = await setup(env, email);
  let release: () => void = () => {};
  net.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await c.handleContent({ type: "submitted", username: "first", password: "first-pw-1" }, frame());
  const first = await open(c, "save");
  if (!first) throw new Error("expected a save session");
  const firstConfirm = c.handle({ type: "inlineSave", nonce: first, decision: "confirm" }, fromTab());
  await vi.waitFor(() => expect(net.held).toBe(1));
  await c.handleContent({ type: "submitted", username: "second", password: "second-pw-1" }, frame());
  const second = await open(c, "save");
  if (!second) throw new Error("expected a second save session");
  const secondConfirm = c.handle(
    { type: "inlineSave", nonce: second, decision: "confirm" },
    fromTab(),
  );
  net.hold = null;
  release();
  expect(await firstConfirm).toEqual(OK);
  expect(await secondConfirm).toEqual(OK);
  const usernames = (await serverItems(env.server, email)).map((i) => i.payload.login.username);
  expect(usernames.sort()).toEqual(["first", "second"]);
});
```

- [ ] **Step 3: Run it and confirm it fails**

Run: `pnpm --filter @pm/extension exec vitest run --project server test/server/inline.test.ts -t "newer banner"`. If the project name differs, run `pnpm --filter @pm/extension exec vitest list` once to find it.
Expected: FAIL. `usernames` is `["first"]`, because the second confirm receives the first one's result.

- [ ] **Step 4: Key the map by nonce**

In `controller.ts`:

```ts
  /** The save being written per banner session; a second confirm (double click) gets the same answer. */
  readonly #saving = new Map<string, Promise<unknown>>();
```

and in `#inlineSave`, replace every `s.tabId` key with `s.nonce`:

```ts
    const running = this.#saving.get(s.nonce);
    if (running) return running;
    // …dismiss branch unchanged…
    const run = this.#confirmSave(s).finally(() => {
      if (this.#saving.get(s.nonce) === run) this.#saving.delete(s.nonce);
    });
    this.#saving.set(s.nonce, run);
    return run;
```

Update the doc comment above `#inlineSave` to read: "…while this banner's write runs, any decision of the same banner gets its answer."

- [ ] **Step 5: Run the inline suite**

Run: `pnpm --filter @pm/extension exec vitest run test/server/inline.test.ts`
Expected: all pass, including "a second confirm while the first is written does not save twice".

- [ ] **Step 6: Commit**

```bash
git add apps/extension/src/background/controller.ts apps/extension/test/server/inline.test.ts
git commit -m "fix(extension): a banner's save is keyed by its session, not its tab

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

#### 1b. `current/old` hint ignores the placeholder

- [ ] **Step 1: Write the failing test** in `describe("classify and new page functions")` of `apps/extension/test/page/fields.test.ts`:

```ts
  test("a placeholder mentioning the old password does not make a new field current", () => {
    document.body.innerHTML = `<form><input type="email" name="email">
      <input type="password" name="password" placeholder="Must differ from your old password">
      <input type="password" name="confirm"></form>`;
    expect(classify(document).map((f) => f.kind)).toEqual(["username", "newPassword", "newPassword"]);
  });
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `pnpm --filter @pm/extension exec vitest run test/page/fields.test.ts -t "placeholder mentioning"`
Expected: FAIL. The second kind is `"password"`.

- [ ] **Step 3: Implement** in `apps/extension/src/page/fields.ts`:

```ts
/** `current…` or `old…` at the start of a word of name/id: the password in use. Placeholders are
 *  prose ("must differ from your old password") and are not trusted for this. */
const CURRENT_HINT = /(?:^|[^a-z])(?:current|old)/;
```

and in `isNewPassword`:

```ts
  if (CURRENT_HINT.test(`${el.name} ${el.id}`.toLowerCase())) return false;
  const h = hints(el);
  if (NEW_HINTS.some((word) => h.includes(word))) return true;
```

- [ ] **Step 4: Run the fields suite**

Run: `pnpm --filter @pm/extension exec vitest run test/page/fields.test.ts`
Expected: all pass (including "current/old hints are never new…").

- [ ] **Step 5: Commit**

```bash
git add apps/extension/src/page/fields.ts apps/extension/test/page/fields.test.ts
git commit -m "fix(extension): a placeholder never marks a new password field as current

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

#### 1c. Export warns about records it cannot include (R1)

- [ ] **Step 1: Write the failing test** `apps/web/test/unexportable.test.ts`:

```ts
import type { VaultItem } from "@pm/client";
import { expect, test } from "vitest";
import { unexportableCount } from "../src/features/transfer/unexportable";

const meta = (id: string, deletedAt: string | null) => ({
  id,
  type: "login" as const,
  folderId: null,
  revision: 1,
  createdAt: "2026-12-03T00:00:00.000Z",
  updatedAt: "2026-12-03T00:00:00.000Z",
  deletedAt,
});

test("counts live records that cannot be decrypted, not trashed ones or readable ones", () => {
  const items = [
    { ...meta("a", null), status: "corrupt" },
    { ...meta("b", "2026-12-01T00:00:00.000Z"), status: "corrupt" },
    { ...meta("c", null), status: "ok", payload: {} },
  ] as VaultItem[];
  expect(unexportableCount(items)).toBe(1);
  expect(unexportableCount([])).toBe(0);
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `pnpm --filter @pm/web exec vitest run test/unexportable.test.ts`
Expected: FAIL. The module is not found.

- [ ] **Step 3: Implement** `apps/web/src/features/transfer/unexportable.ts`:

```ts
import type { VaultItem } from "@pm/client";

/** Live records an export leaves out because they cannot be decrypted. */
export function unexportableCount(items: readonly VaultItem[]): number {
  return items.filter((item) => item.deletedAt === null && item.status !== "ok").length;
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `pnpm --filter @pm/web exec vitest run test/unexportable.test.ts`
Expected: PASS.

- [ ] **Step 5: Wire it into `ExportCard`**

Add the strings to `apps/web/src/i18n/ru.ts` next to the other `transfer.export.*` keys:

```ts
  "transfer.export.corrupt":
    "Повреждённых записей: {count}. Их не удалось расшифровать, поэтому в файл они не попадут.",
  "transfer.export.corruptAccept": "Понятно, экспортировать без них",
```

In `ExportCard.tsx`:
- import `Checkbox` from `@pm/ui` and `unexportableCount` from `./unexportable`;
- add `const [acceptLoss, setAcceptLoss] = useState(false);` next to the other `useState` calls, before the early `return null`;
- after `const online = snapshot.online;` add:

```tsx
  const corrupt = unexportableCount(snapshot.items);
  const blocked = corrupt > 0 && !acceptLoss;
```

- add `!blocked &&` to the `canSubmit` expression;
- change the plain download button to `disabled={!online || blocked}`;
- render this as the first child of the outer `<div className="flex max-w-xl flex-col gap-6">`:

```tsx
      {corrupt > 0 ? (
        <div role="alert" className="flex flex-col gap-2 text-sm">
          <p>{t("transfer.export.corrupt", { count: corrupt })}</p>
          <Checkbox
            label={t("transfer.export.corruptAccept")}
            checked={acceptLoss}
            onCheckedChange={setAcceptLoss}
          />
        </div>
      ) : null}
```

- [ ] **Step 6: Typecheck and test the web package**

Run: `pnpm --filter @pm/web typecheck && pnpm --filter @pm/web test`
Expected: both pass.

- [ ] **Step 7: Commit**

```bash
git add apps/web/src/features/transfer/unexportable.ts apps/web/test/unexportable.test.ts apps/web/src/features/transfer/ExportCard.tsx apps/web/src/i18n/ru.ts
git commit -m "fix(web): export warns about records it cannot decrypt and asks to confirm

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

#### 1d. A sign-in revokes the token it replaces

- [ ] **Step 1: Write the failing tests** at the end of `packages/shared/client/test/vault-store-final.test.ts` (add `vi` to the `vitest` import):

```ts
describe("a sign-in over a stored token", () => {
  test("a password sign-in revokes the token it replaces", async () => {
    const a = await signedInClient(env);
    const old = a.tokens.get();
    if (!old) throw new Error("expected a stored token");
    a.store.lock();
    expect((await a.store.signIn(a.email, a.password, DEVICE)).status).toBe("ok");
    const current = a.tokens.get();
    expect(current).not.toBe(old);
    await vi.waitFor(async () => expect(await isRevoked(old)).toBe(true));
    expect(await isRevoked(current ?? "")).toBe(false);
  });

  test("a two-factor sign-in revokes the token it replaces", async () => {
    const user = await totpUser();
    const client = makeClient(env);
    const signIn = async () => {
      const result = await client.store.signIn(user.email, user.password, DEVICE);
      if (result.status !== "two_factor_required") throw new Error("expected 2FA");
      await client.store.completeTwoFactor(result.challengeToken, {
        method: "totp",
        code: await currentCode(user.secret, env.serverClock),
      });
    };
    await signIn();
    const old = client.tokens.get();
    if (!old) throw new Error("expected a stored token");
    client.store.lock();
    env.serverClock.now += 30_000; // a TOTP code is accepted once
    await signIn();
    expect(client.tokens.get()).not.toBe(old);
    await vi.waitFor(async () => expect(await isRevoked(old)).toBe(true));
  });
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `pnpm --filter @pm/client exec vitest run test/vault-store-final.test.ts -t "over a stored token"`
Expected: both FAIL, with the `waitFor` timing out because `isRevoked(old)` is false.

- [ ] **Step 3: Implement** in `packages/shared/client/src/vault-store.ts`. Add next to `#replaceOpenSession`:

```ts
  /** Stores a fresh sign-in's token and revokes the stored one it replaces (best effort). */
  #adoptToken(token: string): void {
    const previous = this.#tokens.get();
    this.#tokens.set(token);
    // auth.logout never throws and clears the stored token only if it still is `previous`
    if (previous !== null && previous !== token) void this.auth.logout(previous);
  }
```

In `signIn` replace `this.#tokens.set(result.sessionToken);` with `this.#adoptToken(result.sessionToken);`. In `completeTwoFactor` replace `this.#tokens.set(token);` with `this.#adoptToken(token);`.

- [ ] **Step 4: Run the client suites**

Run: `pnpm --filter @pm/client test`
Expected: all pass. The F2 tests ("a session replaced from outside") must still pass.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/client/src/vault-store.ts packages/shared/client/test/vault-store-final.test.ts
git commit -m "fix(client): a new sign-in revokes the session token it replaces

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Server bundle

**Files:**
- Modify: `apps/server/src/db/migrate.ts`
- Modify: `apps/server/src/cli.ts:38`, `apps/server/src/testing.ts:17`, `apps/server/test/global-setup.ts:10`
- Create: `apps/server/build.mjs`
- Modify: `apps/server/package.json`
- Test: `apps/server/test/bundle.test.ts`

**Interfaces:**
- Produces:
  - `runMigrations(db: Db, migrationsFolder: string): Promise<void>`;
  - `pnpm --filter @pm/server build` writes `apps/server/dist/main.js` and `apps/server/dist/cli.js`;
  - the command `node dist/cli.js migrate|create-admin`, run from the package root, with `drizzle/` next to `dist/`.

- [ ] **Step 1: Write the failing test** `apps/server/test/bundle.test.ts`:

```ts
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, inject, test, vi } from "vitest";

const run = promisify(execFile);
const pkg = fileURLToPath(new URL("..", import.meta.url));
const KEY = Buffer.alloc(32, 7).toString("base64");

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  server.close();
  return port;
}

test("the bundle migrates from its own drizzle folder and serves health", async () => {
  await run("node", ["build.mjs"], { cwd: pkg });
  const port = await freePort();
  const env = {
    ...process.env,
    DATABASE_URL: inject("databaseUrl"),
    SERVER_SECRET: KEY,
    TOTP_ENCRYPTION_KEY: KEY,
    WEBAUTHN_RP_ID: "localhost",
    WEBAUTHN_ORIGIN: "http://localhost",
    HOST: "127.0.0.1",
    PORT: String(port),
  };
  const migrated = await run("node", ["dist/cli.js", "migrate"], { cwd: pkg, env });
  expect(migrated.stdout).toContain("Migrations applied");
  const server = spawn("node", ["dist/main.js"], { cwd: pkg, env, stdio: "ignore" });
  try {
    await vi.waitFor(
      async () => {
        const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
        expect(await response.json()).toEqual({ status: "ok" });
      },
      { timeout: 20_000, interval: 250 },
    );
  } finally {
    server.kill("SIGTERM");
    await once(server, "exit");
  }
}, 120_000);
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `pnpm --filter @pm/server exec vitest run test/bundle.test.ts` (Docker must be running).
Expected: FAIL with "Cannot find module …build.mjs".

- [ ] **Step 3: Pass the migrations folder explicitly**

`apps/server/src/db/migrate.ts`:

```ts
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Db } from "./client";
import type * as schema from "./schema";

/**
 * Applies the migrations in `migrationsFolder`. Callers resolve it from their own file, so the
 * same rule works under tsx (src/) and in the bundle (dist/): both sit next to drizzle/.
 */
export async function runMigrations(db: Db, migrationsFolder: string): Promise<void> {
  await migrate(db as PostgresJsDatabase<typeof schema>, { migrationsFolder });
}
```

In `cli.ts` add `import { fileURLToPath } from "node:url";` and `const MIGRATIONS = fileURLToPath(new URL("../drizzle", import.meta.url));`, then call `runMigrations(db, MIGRATIONS)`. Make the same change in `src/testing.ts`, and in `test/global-setup.ts`, whose `../drizzle` also resolves to `apps/server/drizzle`. Change the usage line in `cli.ts` to `"Usage: cli <init|migrate|create-admin>"`.

- [ ] **Step 4: Add the build**

`apps/server/build.mjs`:

```js
// Bundles the server and its CLI into dist/ for the production image (no node_modules there).
import { build } from "esbuild";

await build({
  entryPoints: ["src/main.ts", "src/cli.ts"],
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // CommonJS dependencies (fastify, pino) call require(); ESM output has none of its own
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: "warning",
});
```

In `apps/server/package.json` add the script `"build": "node build.mjs"` and the devDependency `"esbuild": "0.28.2"`, then run `pnpm install`. Check that the lockfile gains only an importer entry for `esbuild@0.28.2`. If pnpm wants to fetch any new package version, stop and report.

- [ ] **Step 5: Run the test and the whole server suite**

Run: `pnpm --filter @pm/server test && pnpm --filter @pm/server typecheck && pnpm lint`
Expected: all pass. Biome may want `build.mjs` formatted; if so, run `pnpm format`.

- [ ] **Step 6: Commit**

```bash
git add apps/server pnpm-lock.yaml
git commit -m "build(server): esbuild bundle for the production image; migrations folder passed in

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Server and Caddy images, production compose, `init.sh`

**Files:**
- Create: `.dockerignore`, `deploy/server/Dockerfile`, `deploy/caddy/Dockerfile`, `deploy/caddy/Caddyfile`
- Create: `deploy/docker-compose.yml` (caddy, server, postgres; backup is added in Task 4), `deploy/.env.example`, `deploy/init.sh`
- Create: `deploy/test/compose.test.yml`, `deploy/test/roundtrip.sh` (configure, build, start and Caddy checks)
- Modify: `.gitignore`, root `package.json`

**Interfaces:**
- Consumes: `pnpm --filter @pm/server build` and `dist/cli.js` (Task 2).
- Produces:
  - compose services `caddy`, `server`, `postgres`; networks `edge` and `internal`; volumes `pgdata`, `caddy-data`, `caddy-config`;
  - `deploy/init.sh [path]`;
  - in `roundtrip.sh`: the bash helpers `c`, `step`, `fail`, `set_env`, `curl_`, `wait_ca`, and the variables `root`, `deploy`, `tmp`, `env_file`, `url`, which Tasks 4–5 extend.

- [ ] **Step 1: `.dockerignore`** (repository root)

```
**/node_modules
**/dist
**/coverage
**/test-results
**/playwright-report
**/.env
deploy/.env*
deploy/rclone.env
.git
.superpowers
*.log
```

- [ ] **Step 2: `deploy/server/Dockerfile`**

```dockerfile
# Build context: repository root.
FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@pm/server..." \
 && pnpm --filter @pm/server build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/drizzle ./drizzle
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
```

- [ ] **Step 3: `deploy/caddy/Caddyfile`**

```
{
	admin off
	email {$ACME_EMAIL}
}

{$PM_DOMAIN} {
	encode zstd gzip

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://api.pwnedpasswords.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
		Referrer-Policy no-referrer
		X-Content-Type-Options nosniff
		X-Frame-Options DENY
		Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
		-Server
	}

	handle /api/* {
		reverse_proxy server:8080
	}

	handle {
		root * /srv
		@assets path /assets/*
		header @assets Cache-Control "public, max-age=31536000, immutable"
		@pages not path /assets/*
		header @pages Cache-Control "no-cache"
		try_files {path} /index.html
		file_server
	}
}
```

Add a comment in `apps/web/vite.config.ts` above `const CSP`: `/** Also in deploy/caddy/Caddyfile; deploy/test/roundtrip.sh checks Caddy sends exactly this. */`.

- [ ] **Step 4: `deploy/caddy/Dockerfile`**

```dockerfile
# Build context: repository root.
FROM node:24-alpine AS web
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@pm/web..." \
 && pnpm --filter @pm/web build

FROM caddy:2-alpine
RUN addgroup -S -g 10002 caddy \
 && adduser -S -D -H -u 10002 -G caddy caddy \
 && mkdir -p /data /config \
 && chown caddy:caddy /data /config
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=web /src/apps/web/dist /srv
USER caddy
```

If `addgroup`/`adduser` fail because the image already defines the user, drop those two lines and use the existing user in `chown` and `USER`. Record this as a deviation.

- [ ] **Step 5: `deploy/.env.example`**

```
# Domain of the instance; Caddy gets a Let's Encrypt certificate for it.
PM_DOMAIN=
# Email for Let's Encrypt expiry notices (required).
ACME_EMAIL=

# Generated by init.sh. Keep this file together with the offline age key: without
# TOTP_ENCRYPTION_KEY users lose their TOTP after a restore.
POSTGRES_PASSWORD=
SERVER_SECRET=
TOTP_ENCRYPTION_KEY=

# Backups: the public age key (age1...) and the rclone target (remote:path or a directory).
# Remote credentials go into rclone.env (see rclone.env.example).
AGE_RECIPIENT=
BACKUP_REMOTE=
BACKUP_SCHEDULE=0 3 * * *
BACKUP_KEEP_DAILY=7
BACKUP_KEEP_WEEKLY=4
BACKUP_KEEP_MONTHLY=6
# healthchecks.io-style URL: GET on success, POST <url>/fail on failure. Empty: no pings.
BACKUP_PING_URL=
BACKUP_TMPFS_SIZE=1g
```

- [ ] **Step 6: `deploy/init.sh`**

```sh
#!/bin/sh
# Creates the instance's .env with fresh secrets. Usage: init.sh [path] (default: .env next to
# this script). Refuses to overwrite: losing TOTP_ENCRYPTION_KEY breaks every user's TOTP.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
target=${1:-$here/.env}
if [ -e "$target" ]; then
  echo "init: $target already exists; refusing to overwrite it" >&2
  exit 1
fi
umask 077
pg=$(openssl rand -hex 32)
secret=$(openssl rand -base64 32)
totp=$(openssl rand -base64 32)
sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$pg|" \
    -e "s|^SERVER_SECRET=.*|SERVER_SECRET=$secret|" \
    -e "s|^TOTP_ENCRYPTION_KEY=.*|TOTP_ENCRYPTION_KEY=$totp|" \
    "$here/.env.example" > "$target"
chmod 600 "$target"
cat >&2 <<EOF
init: created $target with fresh secrets.
Now set PM_DOMAIN, ACME_EMAIL, AGE_RECIPIENT and BACKUP_REMOTE in it.
Keep a copy of this file together with the offline age identity.
EOF
```

- [ ] **Step 7: `deploy/docker-compose.yml`** (backup is added in Task 4)

```yaml
# Production stack. Run from deploy/: docker compose up -d. Configuration: deploy/.env (init.sh).
name: pm

x-hardening: &hardening
  read_only: true
  cap_drop: [ALL]
  security_opt: ["no-new-privileges:true"]
  restart: unless-stopped
  logging:
    driver: json-file
    options: { max-size: "10m", max-file: "3" }

services:
  caddy:
    <<: *hardening
    build: { context: .., dockerfile: deploy/caddy/Dockerfile }
    environment:
      PM_DOMAIN: ${PM_DOMAIN:?set PM_DOMAIN in deploy/.env}
      ACME_EMAIL: ${ACME_EMAIL:?set ACME_EMAIL in deploy/.env}
    # binds 80/443 without capabilities, which no-new-privileges would not honour anyway
    sysctls: { net.ipv4.ip_unprivileged_port_start: 0 }
    ports: ["80:80", "443:443", "443:443/udp"]
    volumes: [caddy-data:/data, caddy-config:/config]
    tmpfs: [/tmp]
    networks: [edge, internal]
    depends_on: { server: { condition: service_healthy } }

  server:
    <<: *hardening
    build: { context: .., dockerfile: deploy/server/Dockerfile }
    environment:
      DATABASE_URL: postgres://pm:${POSTGRES_PASSWORD:?run init.sh}@postgres:5432/pm
      SERVER_SECRET: ${SERVER_SECRET:?run init.sh}
      TOTP_ENCRYPTION_KEY: ${TOTP_ENCRYPTION_KEY:?run init.sh}
      WEBAUTHN_RP_ID: ${PM_DOMAIN}
      WEBAUTHN_ORIGIN: https://${PM_DOMAIN}
      HOST: 0.0.0.0
      PORT: "8080"
      TRUST_PROXY: "true"
    tmpfs: [/tmp]
    networks: [internal]
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
      interval: 10s
      timeout: 5s
      retries: 6
      start_period: 10s
    depends_on: { postgres: { condition: service_healthy } }

  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    security_opt: ["no-new-privileges:true"]
    logging:
      driver: json-file
      options: { max-size: "10m", max-file: "3" }
    environment:
      POSTGRES_USER: pm
      POSTGRES_DB: pm
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?run init.sh}
    volumes: [pgdata:/var/lib/postgresql/data]
    networks: [internal]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U pm -d pm"]
      interval: 5s
      timeout: 5s
      retries: 12

networks:
  edge: {}
  internal: { internal: true }

volumes:
  pgdata: {}
  caddy-data: {}
  caddy-config: {}
```

- [ ] **Step 8: `deploy/test/compose.test.yml`**

```yaml
# Overlay for deploy/test/roundtrip.sh: HTTPS on 127.0.0.1:18443 only.
services:
  caddy:
    ports: !override ["127.0.0.1:18443:443"]
```

- [ ] **Step 9: `deploy/test/roundtrip.sh` with its first stage**

```bash
#!/usr/bin/env bash
# Deploy round trip: build the production stack, serve it, back up, destroy, restore, decrypt.
# Needs Docker and the workspace's node_modules (pnpm install). Usage: deploy/test/roundtrip.sh
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash: pass container paths to docker unchanged

root=$(cd "$(dirname "$0")/../.." && pwd)
deploy="$root/deploy"
# a Windows path under Git Bash so docker can mount it; a plain path elsewhere
tmp=$(cd "$(mktemp -d)" && { pwd -W 2>/dev/null || pwd; })
env_file="$tmp/.env"
url="https://localhost:18443"
export PM_ENV_FILE="$env_file"
export PM_COMPOSE="docker compose -p pm-roundtrip -f $deploy/docker-compose.yml -f $deploy/test/compose.test.yml --env-file $env_file"

# shellcheck disable=SC2086 # PM_COMPOSE is a command line on purpose
c() { $PM_COMPOSE "$@"; }
step() { printf '\n== %s\n' "$*"; }
fail() {
  echo "FAIL: $*" >&2
  exit 1
}
set_env() { sed -i.bak "s|^$1=.*|$1=$2|" "$env_file" && rm -f "$env_file.bak"; }
curl_() { curl -fsS --cacert "$tmp/root.crt" "$@"; }
# Copies Caddy's local CA root (issued for PM_DOMAIN=localhost) once it exists.
wait_ca() {
  rm -f "$tmp/root.crt"
  for _ in $(seq 60); do
    c cp caddy:/data/caddy/pki/authorities/local/root.crt "$tmp/root.crt" >/dev/null 2>&1 && return 0
    sleep 1
  done
  fail "Caddy issued no local CA certificate"
}
cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then c logs --no-color >"$root/deploy-roundtrip.log" 2>&1 || true; fi
  c down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT

step "configure"
"$deploy/init.sh" "$env_file"
if "$deploy/init.sh" "$env_file" 2>/dev/null; then fail "init.sh overwrote an existing .env"; fi
set_env PM_DOMAIN localhost
set_env ACME_EMAIL ci@example.test

step "build and start"
c build
c up -d --wait
c run --rm -T server node dist/cli.js migrate
wait_ca

step "caddy"
curl_ "$url/api/v1/health" | grep -q '"ok"' || fail "API health through Caddy"
headers=$(curl_ -D - -o "$tmp/index.html" "$url/" | tr -d '\r')
csp="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://api.pwnedpasswords.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
grep -iqxF "content-security-policy: $csp" <<<"$headers" || fail "CSP header differs"
grep -iqxF "strict-transport-security: max-age=31536000; includeSubDomains" <<<"$headers" || fail "HSTS header"
grep -q '<div id="root">' "$tmp/index.html" || fail "/ is not the SPA"
curl_ "$url/vault/anything" | cmp -s - "$tmp/index.html" || fail "SPA fallback"
[ -z "$(c port postgres 5432 2>/dev/null || true)" ] || fail "postgres publishes a port"

echo "roundtrip: ok"
```

Check `apps/web/index.html` for the actual root element. If it is not `<div id="root">`, grep for whatever it is.

- [ ] **Step 10: Ignore files and add the script**

`.gitignore`: add `deploy/.env.restored*` and `deploy/rclone.env`. Root `package.json` scripts: `"test:deploy": "bash deploy/test/roundtrip.sh"`.

- [ ] **Step 11: Lint and run**

Run:

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/mnt" -w /mnt koalaman/shellcheck:stable deploy/init.sh deploy/test/roundtrip.sh
pnpm test:deploy
```

Expected: shellcheck prints nothing; the roundtrip ends with `roundtrip: ok`. The first build takes several minutes. On failure, read `deploy-roundtrip.log`.

- [ ] **Step 12: Commit**

```bash
git add --chmod=+x deploy/init.sh deploy/test/roundtrip.sh
git add .dockerignore .gitignore package.json apps/web/vite.config.ts deploy
git commit -m "feat(deploy): server and Caddy images, production compose, init.sh, roundtrip check

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Backup container

**Files:**
- Create: `deploy/backup/Dockerfile`, `deploy/backup/pm-backup`, and `deploy/backup/lib.sh`, `backup.sh`, `verify.sh`, `restore.sh`
- Create: `deploy/rclone.env.example`, `deploy/test/ping-server.mjs`
- Modify: `deploy/docker-compose.yml` (service `backup`, network `egress`), `deploy/test/compose.test.yml`, `deploy/test/roundtrip.sh`

**Interfaces:**
- Consumes: compose services from Task 3; the roundtrip helpers `c`, `step`, `fail`, `set_env`.
- Produces: the subcommands `pm-backup cron|backup|verify|restore <archive> <identity>|restore-env <archive> <identity>|keygen`. The two restore subcommands are implemented here and driven by Task 5's host script. Archives go to `$BACKUP_REMOTE/{daily,weekly,monthly}/pm-*.tar.age`.

- [ ] **Step 1: `deploy/backup/lib.sh`**

```sh
# shellcheck shell=sh
# Helpers shared by the backup scripts. Logs go to stderr; stdout carries data only.

log() { printf '%s pm-backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() {
  log "$*"
  exit 1
}

require_env() {
  for name in "$@"; do
    eval "value=\${$name:-}"
    # shellcheck disable=SC2154 # assigned by eval
    [ -n "$value" ] || die "config: $name is not set"
  done
}

# psql against database $1: unaligned, tuples only, no psqlrc, stop on the first error.
q() {
  db=$1
  shift
  psql -X -q -v ON_ERROR_STOP=1 -At -d "$db" "$@"
}

# The comparable state of database $1: schema version and exact row counts of every public table.
db_state() {
  db=$1
  migrations=$(q "$db" -c 'select count(*) from drizzle.__drizzle_migrations')
  last_hash=$(q "$db" -c 'select hash from drizzle.__drizzle_migrations order by id desc limit 1')
  counts='{}'
  for table in $(q "$db" -c "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1"); do
    n=$(q "$db" -c "select count(*) from public.\"$table\"")
    counts=$(printf '%s' "$counts" | jq -c --arg t "$table" --argjson n "$n" '. + {($t): $n}')
  done
  jq -cn --argjson m "$migrations" --arg h "$last_hash" --argjson c "$counts" \
    '{schema: {migrations: $m, lastHash: $h}, counts: $c}'
}

# Fails (naming every difference) unless database $1 matches the manifest $2. $3 names the step.
compare_state() {
  expected=$(jq -cS '{schema, counts}' "$2")
  actual=$(db_state "$1" | jq -cS .)
  [ "$expected" = "$actual" ] && return 0
  differences=$(jq -rn --argjson e "$expected" --argjson a "$actual" '
    [ (($e.counts + $a.counts) | keys[]) as $t
      | select($e.counts[$t] != $a.counts[$t])
      | "\($t): expected \($e.counts[$t]), got \($a.counts[$t])" ]
    + (if $e.schema != $a.schema then ["schema: expected \($e.schema | tojson), got \($a.schema | tojson)"] else [] end)
    | join("; ")')
  die "$3: restored database differs from the manifest: $differences"
}

# ping ok | ping fail <logfile>. Never fails the caller.
ping() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  if [ "$1" = ok ]; then
    curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_PING_URL" || log "ping: the success ping failed"
  else
    tail -n 100 "$2" | curl -fsS -m 10 --retry 3 -o /dev/null --data-binary @- "$BACKUP_PING_URL/fail" ||
      log "ping: the failure ping failed"
  fi
  return 0
}
```

- [ ] **Step 2: `deploy/backup/verify.sh`**

```sh
#!/bin/sh
# Restores a dump into a scratch database and compares it with the manifest.
# Usage: verify.sh <db.dump> <manifest.json>
set -eu
# shellcheck disable=SC1091
. "$(dirname "$0")/lib.sh"
dump=$1
manifest=$2
scratch="pm_verify_$(date -u +%Y%m%d%H%M%S)_$$"
cleanup() {
  q postgres -c "drop database if exists \"$scratch\" with (force)" >/dev/null 2>&1 ||
    log "verify: could not drop $scratch"
}
trap cleanup EXIT
q postgres -c "create database \"$scratch\"" >/dev/null || die "verify: create database failed"
pg_restore --no-owner --exit-on-error -d "$scratch" "$dump" || die "verify: pg_restore failed"
compare_state "$scratch" "$manifest" verify
log "verify: the restored copy matches the manifest"
```

- [ ] **Step 3: `deploy/backup/backup.sh`**

```sh
#!/bin/sh
# One run: dump, verify (Sundays or on request), encrypt, upload, rotate.
# Usage: backup.sh backup|verify. verify stops after the check and uploads nothing.
set -eu
here=$(dirname "$0")
# shellcheck disable=SC1091
. "$here/lib.sh"
mode=${1:-backup}
require_env PGHOST PGUSER PGPASSWORD PGDATABASE
[ "$mode" = verify ] || require_env AGE_RECIPIENT BACKUP_REMOTE

exec 9>/tmp/pm-backup.lock
flock -n 9 || die "lock: another backup is already running"

dow=${PM_BACKUP_DOW:-$(date -u +%u)}
dom=${PM_BACKUP_DOM:-$(date -u +%d)}
work=$(mktemp -d /work/run.XXXXXX)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' INT TERM

# Dumps with row counts taken before and after; a write in between means retry once.
STATE=
attempt=1
while :; do
  before=$(db_state "$PGDATABASE")
  pg_dump -Fc -f "$work/db.dump" "$PGDATABASE" || die "dump: pg_dump failed"
  after=$(db_state "$PGDATABASE")
  if [ "$before" = "$after" ]; then
    STATE=$before
    break
  fi
  [ "$attempt" -lt 2 ] || die "dump: the database changed during the dump twice"
  log "dump: the database changed during the dump; retrying"
  attempt=2
done
now=$(date -u +%Y%m%dT%H%M%SZ)
printf '%s' "$STATE" | jq -c --arg at "$now" '{format: 1, createdAt: $at} + .' >"$work/manifest.json"

if [ "$mode" = verify ] || [ "$dow" = 7 ]; then
  "$here/verify.sh" "$work/db.dump" "$work/manifest.json"
fi
if [ "$mode" = verify ]; then exit 0; fi

[ -r /config/.env ] || die "config: /config/.env is not readable"
cp /config/.env "$work/env"
name="pm-$now.tar.age"
tar -C "$work" -cf "$work/backup.tar" manifest.json db.dump env || die "archive: tar failed"
age -r "$AGE_RECIPIENT" -o "$work/$name" "$work/backup.tar" || die "encrypt: age failed"
size=$(wc -c <"$work/$name" | tr -d ' ')

upload() {
  dest="$BACKUP_REMOTE/$1"
  rclone copyto "$work/$name" "$dest/$name.partial" || die "upload: $1: rclone copyto failed"
  remote=$(rclone lsjson "$dest/$name.partial" | jq '.[0].Size // -1')
  [ "$remote" = "$size" ] || die "upload: $1: size mismatch (remote $remote, local $size)"
  rclone moveto "$dest/$name.partial" "$dest/$name" || die "upload: $1: rclone moveto failed"
  log "upload: $1/$name ($size bytes)"
}

prune() {
  tier=$1
  keep=$2
  case $keep in '' | *[!0-9]* | 0) die "config: keep count for $tier must be a positive integer" ;; esac
  dest="$BACKUP_REMOTE/$tier"
  rclone delete --max-depth 1 --include '*.partial' "$dest" || log "prune: $tier: could not delete partial uploads"
  old=$(rclone lsf --files-only --max-depth 1 --include 'pm-*.tar.age' "$dest" | sort -r | tail -n +"$((keep + 1))")
  for file in $old; do
    rclone deletefile "$dest/$file" || die "prune: $tier: could not delete $file"
    log "prune: deleted $tier/$file"
  done
}

upload daily
[ "$dow" != 7 ] || upload weekly
[ "$dom" != 01 ] || upload monthly
prune daily "${BACKUP_KEEP_DAILY:-7}"
prune weekly "${BACKUP_KEEP_WEEKLY:-4}"
prune monthly "${BACKUP_KEEP_MONTHLY:-6}"
log "backup: $name done"
```

Pruning the `weekly` and `monthly` tiers before their first upload is fine: `rclone lsf` on a missing local directory or empty prefix prints nothing. If a backend errors on a missing path, guard `prune` with `rclone lsf … 2>/dev/null || true` for the listing only.

- [ ] **Step 4: `deploy/backup/restore.sh`**

```sh
#!/bin/sh
# Usage: restore.sh env|db <archive> <identity>
#   env  prints the archived .env on stdout
#   db   replaces database $PGDATABASE with the archived dump and checks it against the manifest
set -eu
# shellcheck disable=SC1091
. "$(dirname "$0")/lib.sh"
[ $# -eq 3 ] || die "usage: restore.sh env|db <archive> <identity>"
mode=$1
archive=$2
identity=$3
[ -r "$archive" ] || die "restore: cannot read $archive"
[ -r "$identity" ] || die "restore: cannot read $identity"
work=$(mktemp -d /work/restore.XXXXXX)
trap 'rm -rf "$work"' EXIT
age -d -i "$identity" -o "$work/backup.tar" "$archive" ||
  die "restore: age could not decrypt the archive (wrong identity?)"
tar -C "$work" -xf "$work/backup.tar" manifest.json db.dump env ||
  die "restore: the archive is not a pm backup"
[ "$(jq -r .format "$work/manifest.json")" = 1 ] || die "restore: unsupported manifest format"
case $mode in
  env) cat "$work/env" ;;
  db)
    require_env PGHOST PGUSER PGPASSWORD PGDATABASE
    q postgres -c "drop database if exists \"$PGDATABASE\" with (force)" >/dev/null
    q postgres -c "create database \"$PGDATABASE\"" >/dev/null
    pg_restore --no-owner --exit-on-error -d "$PGDATABASE" "$work/db.dump" ||
      die "restore: pg_restore failed"
    compare_state "$PGDATABASE" "$work/manifest.json" restore
    log "restore: database restored from the backup of $(jq -r .createdAt "$work/manifest.json")"
    ;;
  *) die "usage: restore.sh env|db <archive> <identity>" ;;
esac
```

- [ ] **Step 5: `deploy/backup/pm-backup`**

```sh
#!/bin/sh
# Entry point of the backup container.
set -eu
lib=/usr/local/lib/pm-backup
# shellcheck disable=SC1091
. "$lib/lib.sh"
cmd=${1:-cron}
[ $# -eq 0 ] || shift
case $cmd in
  cron)
    require_env AGE_RECIPIENT BACKUP_REMOTE
    printf '' | age -r "$AGE_RECIPIENT" >/dev/null 2>&1 || die "config: AGE_RECIPIENT is not a valid age public key"
    schedule=${BACKUP_SCHEDULE:-0 3 * * *}
    printf '%s /usr/local/bin/pm-backup backup\n' "$schedule" >/tmp/crontab
    log "cron: schedule '$schedule' (UTC), target $BACKUP_REMOTE"
    exec supercronic -quiet /tmp/crontab
    ;;
  backup | verify)
    logfile=$(mktemp /tmp/pm-backup-log.XXXXXX)
    if "$lib/backup.sh" "$cmd" 2>"$logfile"; then
      cat "$logfile" >&2
      ping ok
      rm -f "$logfile"
    else
      status=$?
      cat "$logfile" >&2
      ping fail "$logfile"
      rm -f "$logfile"
      exit "$status"
    fi
    ;;
  restore-env) exec "$lib/restore.sh" env "$@" ;;
  restore) exec "$lib/restore.sh" db "$@" ;;
  keygen) exec age-keygen ;;
  *) die "usage: pm-backup cron|backup|verify|restore <archive> <identity>|restore-env <archive> <identity>|keygen" ;;
esac
```

- [ ] **Step 6: `deploy/backup/Dockerfile`** (build context: `deploy/backup`)

```dockerfile
FROM alpine:3.22
RUN apk add --no-cache postgresql17-client age rclone supercronic curl jq tar \
 && addgroup -S -g 10001 backup \
 && adduser -S -D -H -u 10001 -G backup backup \
 && mkdir -p /work /backups \
 && chown backup:backup /work /backups
COPY lib.sh backup.sh verify.sh restore.sh /usr/local/lib/pm-backup/
COPY pm-backup /usr/local/bin/pm-backup
RUN chmod 0755 /usr/local/lib/pm-backup/*.sh /usr/local/bin/pm-backup
# read-only root: rclone and friends keep their state in the tmpfs
ENV HOME=/tmp XDG_CACHE_HOME=/tmp/.cache
USER backup
ENTRYPOINT ["pm-backup"]
CMD ["cron"]
```

- [ ] **Step 7: Add the service to `deploy/docker-compose.yml`**

Under `services:`:

```yaml
  backup:
    <<: *hardening
    build: { context: ./backup }
    environment:
      PGHOST: postgres
      PGUSER: pm
      PGDATABASE: pm
      PGPASSWORD: ${POSTGRES_PASSWORD:?run init.sh}
      AGE_RECIPIENT: ${AGE_RECIPIENT:-}
      BACKUP_REMOTE: ${BACKUP_REMOTE:-}
      BACKUP_SCHEDULE: ${BACKUP_SCHEDULE:-0 3 * * *}
      BACKUP_KEEP_DAILY: ${BACKUP_KEEP_DAILY:-7}
      BACKUP_KEEP_WEEKLY: ${BACKUP_KEEP_WEEKLY:-4}
      BACKUP_KEEP_MONTHLY: ${BACKUP_KEEP_MONTHLY:-6}
      BACKUP_PING_URL: ${BACKUP_PING_URL:-}
    # rclone remotes are configured through RCLONE_CONFIG_* variables in this optional file
    env_file:
      - path: ./rclone.env
        required: false
    volumes:
      - ${PM_ENV_FILE:-./.env}:/config/.env:ro
    tmpfs:
      - /tmp
      - /work:size=${BACKUP_TMPFS_SIZE:-1g},uid=10001,gid=10001,mode=0700
    networks: [internal, egress]
    depends_on: { postgres: { condition: service_healthy } }
```

Under `networks:` add `egress: {}`.

`deploy/rclone.env.example`:

```
# rclone remote for BACKUP_REMOTE, configured through environment variables
# (https://rclone.org/docs/#config-file). Copy to rclone.env. Example for Backblaze B2:
# RCLONE_CONFIG_B2_TYPE=b2
# RCLONE_CONFIG_B2_ACCOUNT=...
# RCLONE_CONFIG_B2_KEY=...
# then BACKUP_REMOTE=b2:my-bucket/pm in .env
```

- [ ] **Step 8: Test overlay and ping server**

`deploy/test/ping-server.mjs`:

```js
// Stand-in for a healthchecks.io-style ping URL: appends "METHOD path" to /tmp/requests.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    appendFileSync("/tmp/requests", `${req.method} ${req.url}\n`);
    res.writeHead(200).end("OK");
  });
}).listen(8080);
```

Append to `deploy/test/compose.test.yml`:

```yaml
  backup:
    volumes: [backups:/backups]
  ping:
    image: node:24-alpine
    command: ["node", "/ping-server.mjs"]
    volumes: ["./ping-server.mjs:/ping-server.mjs:ro"]
    read_only: true
    tmpfs: [/tmp]
    networks: [internal]

volumes:
  backups: {}
```

- [ ] **Step 9: Extend `roundtrip.sh`**

In "configure", after `set_env ACME_EMAIL …`, add:

```bash
set_env BACKUP_REMOTE /backups
set_env BACKUP_KEEP_DAILY 2
set_env BACKUP_PING_URL http://ping:8080/hc
```

In "build and start", insert between `c build` and `c up -d --wait`:

```bash
c run --rm --no-deps -T backup keygen >"$tmp/age.key" 2>/dev/null
recipient=$(sed -n 's/^# public key: //p' "$tmp/age.key")
[ -n "$recipient" ] || fail "keygen printed no public key"
set_env AGE_RECIPIENT "$recipient"
if c run --rm --no-deps -T -e AGE_RECIPIENT=age1notakey backup cron 2>/dev/null; then
  fail "the backup container started with an invalid age recipient"
fi
```

Before the final `echo "roundtrip: ok"`, add:

```bash
step "backup"
requests() { c exec -T ping cat /tmp/requests 2>/dev/null || true; }
archives() { c exec -T backup sh -c "ls /backups/$1 2>/dev/null | grep -c '^pm-.*\.tar\.age$' || true"; }
# a Sunday that is also the 1st: verify, daily, weekly and monthly in one run
# captured, not piped: grep -q closing the pipe early would fail the run under pipefail
sunday=$(c exec -T -e PM_BACKUP_DOW=7 -e PM_BACKUP_DOM=01 backup pm-backup backup 2>&1)
grep -q "verify: the restored copy matches" <<<"$sunday" || fail "the Sunday backup did not verify"
sleep 1 # archive names have one-second resolution
c exec -T -e PM_BACKUP_DOW=1 -e PM_BACKUP_DOM=02 backup pm-backup backup
sleep 1
c exec -T -e PM_BACKUP_DOW=1 -e PM_BACKUP_DOM=02 backup pm-backup backup
[ "$(archives daily)" = 2 ] || fail "daily keeps $(archives daily) archives, expected 2"
[ "$(archives weekly)" = 1 ] || fail "weekly holds $(archives weekly) archives, expected 1"
[ "$(archives monthly)" = 1 ] || fail "monthly holds $(archives monthly) archives, expected 1"
[ "$(requests | grep -cx 'GET /hc')" = 3 ] || fail "expected 3 success pings"

step "a failed backup is reported and keeps the rotation window"
if c exec -T -e BACKUP_REMOTE=missing-remote:x backup pm-backup backup 2>/dev/null; then
  fail "a backup to a missing remote succeeded"
fi
requests | grep -qx 'POST /hc/fail' || fail "no failure ping"
[ "$(archives daily)" = 2 ] || fail "a failed backup changed the daily tier"
```

- [ ] **Step 10: Lint and run**

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/mnt" -w /mnt koalaman/shellcheck:stable deploy/init.sh deploy/test/roundtrip.sh deploy/backup/*.sh deploy/backup/pm-backup
pnpm test:deploy
```

Expected: no shellcheck findings; `roundtrip: ok`. If `apk add` reports a missing package (for example `supercronic` or `postgresql17-client` on Alpine 3.22), stop and report it. Do not download binaries.

- [ ] **Step 11: Commit**

```bash
git add --chmod=+x deploy/backup/pm-backup deploy/backup/backup.sh deploy/backup/verify.sh deploy/backup/restore.sh
git add deploy
git commit -m "feat(deploy): backup container with age, rclone rotation, restore check and ping

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Host restore and update, smoke client, full round trip

**Files:**
- Create: `deploy/restore.sh`, `deploy/update.sh`, `apps/web/e2e/deploy-smoke.ts`
- Modify: `deploy/test/roundtrip.sh`

**Interfaces:**
- Consumes:
  - `pm-backup restore-env|restore` (Task 4);
  - `PM_ENV_FILE` and `PM_COMPOSE` (exported by roundtrip in Task 3);
  - `@pm/client`: `createApiClient({ baseUrl, tokenStore })`, `memoryTokenStore()`, `new AuthService(api, tokens)`, `new VaultStore({ api, auth, tokens, syncIntervalMs, autoLock })`, `auth.register(email, password, invite)`, `store.signIn(email, password, device)`, `store.createItem(payload)`, `store.getSnapshot()`, `store.signOut()`;
  - `initCrypto()` from `@pm/crypto`.
- Produces:
  - `deploy/restore.sh [--env-only] [--yes] <archive> <identity>`, which writes `<dir of PM_ENV_FILE>/.env.restored`;
  - `deploy/update.sh [--no-pull]`;
  - `tsx e2e/deploy-smoke.ts seed <url> <invite> <file>` and `tsx e2e/deploy-smoke.ts verify <url> <file>`.

- [ ] **Step 1: `apps/web/e2e/deploy-smoke.ts`**

```ts
// Used by deploy/test/roundtrip.sh, not by Playwright: seeds a real encrypted record through the
// deployed stack, and after the database was destroyed and restored, decrypts it again.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { AuthService, createApiClient, memoryTokenStore, VaultStore } from "@pm/client";
import { initCrypto } from "@pm/crypto";
import type { ItemPayload } from "@pm/vault";

type Saved = { email: string; password: string; itemId: string; payload: ItemPayload };
const DEVICE = { name: "deploy-smoke", type: "web" } as const;

function connect(url: string) {
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: `${url}/api/v1`, tokenStore: tokens });
  const auth = new AuthService(api, tokens);
  const store = new VaultStore({ api, auth, tokens, syncIntervalMs: 0, autoLock: false });
  return { auth, store };
}

async function signIn(store: VaultStore, email: string, password: string) {
  const result = await store.signIn(email, password, DEVICE);
  if (result.status !== "ok") throw new Error(`sign-in did not finish: ${result.status}`);
  const snapshot = store.getSnapshot();
  if (snapshot.state !== "unlocked") throw new Error(`expected unlocked, got ${snapshot.state}`);
  return snapshot;
}

async function seed(url: string, invite: string, file: string) {
  const email = `smoke-${randomUUID()}@example.test`;
  const password = `Deploy smoke ${randomUUID()}`;
  const { auth, store } = connect(url);
  await auth.register(email, password, invite);
  await signIn(store, email, password);
  const item = await store.createItem({
    schemaVersion: 1,
    type: "login",
    name: "Deploy smoke",
    favorite: false,
    login: {
      username: "smoke",
      password: randomUUID(),
      uris: [{ uri: "https://smoke.example.test", match: "domain" }],
    },
    passwordHistory: [],
  });
  if (item.status !== "ok") throw new Error("the new record cannot be read back");
  const saved: Saved = { email, password, itemId: item.id, payload: item.payload };
  writeFileSync(file, JSON.stringify(saved));
  await store.signOut();
}

async function verify(url: string, file: string) {
  const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
  const { store } = connect(url);
  const snapshot = await signIn(store, saved.email, saved.password);
  const item = snapshot.items.find((i) => i.id === saved.itemId);
  if (!item || item.status !== "ok") throw new Error("the seeded record is missing or unreadable");
  if (!isDeepStrictEqual(item.payload, saved.payload)) throw new Error("the restored record differs");
  await store.signOut();
}

await initCrypto();
const [command, url, ...rest] = process.argv.slice(2);
if (command === "seed" && url && rest.length === 2) await seed(url, rest[0] ?? "", rest[1] ?? "");
else if (command === "verify" && url && rest.length === 1) await verify(url, rest[0] ?? "");
else {
  console.error("usage: deploy-smoke.ts seed <url> <invite> <file> | verify <url> <file>");
  process.exit(2);
}
console.log(`deploy-smoke: ${command} ok`);
```

If `createItem` returns something other than a `VaultItem`, adapt it to the real return type and keep the "payload as the store reads it" comparison. Run `pnpm --filter @pm/web typecheck`, which covers `e2e/` through `tsconfig.node.json`.

- [ ] **Step 2: `deploy/restore.sh`**

```sh
#!/bin/sh
# Restores an encrypted backup. Run from anywhere; see docs/operations/restore.md.
# Usage: restore.sh [--env-only] [--yes] <archive> <age-identity>
#   --env-only  only write the archived .env to .env.restored (a fresh VPS has no .env yet)
#   --yes       do not ask before replacing the database
# Overrides: PM_ENV_FILE (default deploy/.env), PM_COMPOSE (default: docker compose -f deploy/docker-compose.yml)
set -eu
export MSYS_NO_PATHCONV=1
here=$(cd "$(dirname "$0")" && pwd)
env_file=${PM_ENV_FILE:-$here/.env}
compose=${PM_COMPOSE:-docker compose -f $here/docker-compose.yml}
restored="$(dirname "$env_file")/.env.restored"

die() {
  echo "restore: $*" >&2
  exit 1
}
usage() { die "usage: restore.sh [--env-only] [--yes] <archive> <age-identity>"; }

env_only=0
yes=0
while [ $# -gt 0 ]; do
  case $1 in
    --env-only) env_only=1 ;;
    --yes) yes=1 ;;
    -*) usage ;;
    *) break ;;
  esac
  shift
done
[ $# -eq 2 ] || usage
[ -f "$1" ] || die "no such archive: $1"
[ -f "$2" ] || die "no such identity file: $2"

# docker needs a host path it can mount; Git Bash's pwd -W gives the Windows form
host_dir() { (cd "$(dirname "$1")" && { pwd -W 2>/dev/null || pwd; }); }
archive_dir=$(host_dir "$1")
identity_dir=$(host_dir "$2")
archive="/in/archive/$(basename "$1")"
identity="/in/identity/$(basename "$2")"

umask 077
# Writes the archived .env to $restored only if the command succeeded (a pipeline would hide
# a failed decryption behind an empty file).
save_env() {
  partial="$restored.partial"
  if ! "$@" >"$partial"; then
    rm -f "$partial"
    die "could not decrypt the archive (wrong identity?); nothing was changed"
  fi
  mv "$partial" "$restored"
}

if [ "$env_only" = 1 ]; then
  docker build -q -t pm-backup-restore "$here/backup" >/dev/null
  save_env docker run --rm -v "$archive_dir:/in/archive:ro" -v "$identity_dir:/in/identity:ro" \
    pm-backup-restore restore-env "$archive" "$identity"
  echo "restore: wrote $restored; review it and rename it to .env" >&2
  exit 0
fi

if [ "$yes" != 1 ]; then
  printf 'This replaces the database with the backup. Type RESTORE to continue: ' >&2
  read -r answer || answer=
  [ "$answer" = RESTORE ] || die "cancelled; nothing was changed"
fi

run_backup() {
  # shellcheck disable=SC2086 # compose is a command line on purpose
  $compose run --rm -T -v "$archive_dir:/in/archive:ro" -v "$identity_dir:/in/identity:ro" backup "$@"
}

# decrypt first: a wrong identity must fail before the server is stopped
save_env run_backup restore-env "$archive" "$identity"
# shellcheck disable=SC2086
$compose stop server
# shellcheck disable=SC2086
$compose up -d --wait postgres
run_backup restore "$archive" "$identity"
# shellcheck disable=SC2086
$compose up -d server

names() { sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' "$1" | sort; }
if [ -f "$env_file" ]; then
  changed=""
  for name in $(names "$restored"); do
    if [ "$(grep "^$name=" "$restored")" != "$(grep "^$name=" "$env_file" || true)" ]; then
      changed="$changed $name"
    fi
  done
  if [ -n "$changed" ]; then
    echo "restore: the archived .env differs from $env_file in:$changed" >&2
    echo "restore: review $restored; without the archived TOTP_ENCRYPTION_KEY users lose their TOTP" >&2
  fi
fi
echo "restore: done; the archived .env is in $restored" >&2
```

`save_env` runs the command with stdout redirected to a `.partial` file, so a failed decryption leaves no `.env.restored` (Review Focus 1). The `umask 077` at the top keeps the file at mode 600. `.env.restored.partial` is covered by the `.gitignore` entry only if it is written as `deploy/.env.restored*`; use that pattern in Task 3 Step 10.

- [ ] **Step 3: `deploy/update.sh`**

```sh
#!/bin/sh
# Updates the instance: pull, build, back up, migrate, restart. A failed backup stops the update
# before the migrations. Usage: update.sh [--no-pull]   (overrides: PM_COMPOSE)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
compose=${PM_COMPOSE:-docker compose -f $here/docker-compose.yml}
pull=1
[ "${1:-}" != --no-pull ] || pull=0

[ "$pull" = 0 ] || git -C "$here/.." pull --ff-only
# shellcheck disable=SC2086 # compose is a command line on purpose
$compose build
# shellcheck disable=SC2086
$compose up -d --wait postgres
# shellcheck disable=SC2086
$compose run --rm -T backup backup
# shellcheck disable=SC2086
$compose run --rm -T server node dist/cli.js migrate
# shellcheck disable=SC2086
$compose up -d --wait
docker image prune -f >/dev/null
echo "update: done" >&2
```

- [ ] **Step 4: Complete `roundtrip.sh`**

In "caddy", after the postgres-port check, add the seed:

```bash
step "seed"
invite=$(c run --rm -T server node dist/cli.js create-admin | tail -n 1)
export NODE_EXTRA_CA_CERTS="$tmp/root.crt"
(cd "$root/apps/web" && pnpm exec tsx e2e/deploy-smoke.ts seed "$url" "$invite" "$tmp/smoke.json")
```

Before the final `echo "roundtrip: ok"`, add:

```bash
step "update refuses to migrate after a failed backup"
if out=$(BACKUP_REMOTE=missing-remote:x "$deploy/update.sh" --no-pull 2>&1); then
  fail "update.sh succeeded although its backup failed"
fi
if grep -q "Migrations applied" <<<"$out"; then fail "update.sh migrated after a failed backup"; fi

step "fetch the newest archive"
archive=$(c exec -T backup sh -c "ls /backups/daily | grep '^pm-.*\.tar\.age$' | sort | tail -n 1")
c cp "backup:/backups/daily/$archive" "$tmp/$archive"

step "wrong identity"
c run --rm --no-deps -T backup keygen >"$tmp/other.key" 2>/dev/null
if "$deploy/restore.sh" --env-only "$tmp/$archive" "$tmp/other.key" 2>/dev/null; then
  fail "restore accepted the wrong identity"
fi
[ ! -e "$tmp/.env.restored" ] || fail "a failed restore left .env.restored"

step "declined restore"
if echo nope | "$deploy/restore.sh" "$tmp/$archive" "$tmp/age.key" 2>/dev/null; then
  fail "restore went ahead without RESTORE"
fi
curl_ "$url/api/v1/health" | grep -q '"ok"' || fail "a declined restore stopped the server"

step "destroy and restore"
c down -v
"$deploy/restore.sh" --env-only "$tmp/$archive" "$tmp/age.key"
cmp -s "$tmp/.env.restored" "$env_file" || fail ".env.restored differs from the original .env"
"$deploy/restore.sh" --yes "$tmp/$archive" "$tmp/age.key"
c up -d --wait
wait_ca

step "decrypt after restore"
(cd "$root/apps/web" && pnpm exec tsx e2e/deploy-smoke.ts verify "$url" "$tmp/smoke.json")
```

The update step depends on shell environment variables overriding `--env-file` values during compose interpolation (documented compose behaviour). The update step also rebuilds from cache and leaves the stack up, because the failure happens before `up -d`.

- [ ] **Step 5: Lint, typecheck and run**

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/mnt" -w /mnt koalaman/shellcheck:stable deploy/*.sh deploy/test/roundtrip.sh deploy/backup/*.sh deploy/backup/pm-backup
pnpm --filter @pm/web typecheck && pnpm lint
pnpm test:deploy
```

Expected: no findings, typecheck and lint pass, `roundtrip: ok`, and `deploy-smoke: verify ok` printed after the restore.

- [ ] **Step 6: Commit**

```bash
git add --chmod=+x deploy/restore.sh deploy/update.sh
git add deploy apps/web/e2e/deploy-smoke.ts
git commit -m "feat(deploy): restore and update scripts; roundtrip decrypts a record after restore

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: CI

**Files:**
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `pnpm test:deploy` (Tasks 3–5).

- [ ] **Step 1: Cache Playwright browsers in `check`**

After `pnpm install --frozen-lockfile`, replace the `playwright install` step with:

```yaml
      - name: Playwright version
        id: playwright
        run: echo "version=$(pnpm --filter @pm/web exec playwright --version | awk '{print $2}')" >> "$GITHUB_OUTPUT"
      - uses: actions/cache@v4
        with:
          path: ~/.cache/ms-playwright
          key: playwright-${{ runner.os }}-${{ steps.playwright.outputs.version }}
      # also covers @pm/extension: both packages pin the same Playwright (1.65.1); with a cache hit
      # this only installs the system dependencies
      - run: pnpm --filter @pm/web exec playwright install --with-deps chromium
```

- [ ] **Step 2: Add the `deploy` job**

```yaml
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v5
        with:
          node-version: 24
          cache: pnpm
      - run: pnpm install --frozen-lockfile
      - run: shellcheck deploy/*.sh deploy/test/roundtrip.sh deploy/backup/*.sh deploy/backup/pm-backup
      - run: pnpm test:deploy
      - uses: actions/upload-artifact@v4
        if: failure()
        with:
          name: deploy-roundtrip-log
          path: deploy-roundtrip.log
          retention-days: 7
```

- [ ] **Step 3: Validate the workflow locally**

Run: `pnpm lint`. Biome ignores YAML, so read the YAML diff by eye and check that the indentation matches the existing job. There is no `gh` CLI here. The first real run happens when the branch is pushed, and Task 7's final report must tell the user to check the Actions tab.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: deploy round trip job; cache Playwright browsers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Operations docs, README, spec rulings

**Files:**
- Create: `docs/operations/install.md`, `docs/operations/restore.md`, `docs/operations/update.md`
- Modify: `README.md`, `docs/superpowers/specs/2026-12-03-backups-operations-design.md`

- [ ] **Step 1: `docs/operations/install.md`** (Russian, like the rest of the docs). Sections and exact commands:

1. **Требования.**
   - VPS с Docker Engine и плагином Compose v2.24+;
   - домен с A/AAAA-записью на VPS;
   - открытые порты 80 и 443 (TCP и UDP);
   - `git`, `openssl`.
2. **Ключ бэкапов (на своей машине, не на VPS).** `age-keygen -o pm-backup.key`. Строка `# public key: age1…` — это `AGE_RECIPIENT`. Файл `pm-backup.key` хранится офлайн, без него бэкапы не расшифровать.
3. **Установка.** `git clone … && cd …/deploy`, `./init.sh`, затем правка `.env`: `PM_DOMAIN`, `ACME_EMAIL`, `AGE_RECIPIENT`, `BACKUP_REMOTE`. Если нужно, настройка rclone: `cp rclone.env.example rclone.env`, затем правка `rclone.env`. Для локального каталога в `BACKUP_REMOTE` нужно добавить том в `docker-compose.override.yml`, пример в документе:

   ```yaml
   services:
     backup:
       volumes: ["/srv/pm-backups:/backups"]
   ```

   Владелец каталога — UID 10001: `sudo chown 10001:10001 /srv/pm-backups`.
4. **Запуск.**
   - `docker compose up -d`;
   - `docker compose run --rm server node dist/cli.js migrate`;
   - `docker compose run --rm server node dist/cli.js create-admin`;
   - открыть `https://PM_DOMAIN/register?invite=…`. Сначала проверить настоящий маршрут регистрации в `apps/web/src/app`; если путь другой, указать его.
5. **Проверка бэкапа.** `docker compose run --rm backup backup`, затем `docker compose logs backup`, затем проверить в хранилище `daily/`. Если задан `BACKUP_PING_URL`, в сервисе мониторинга должен появиться ping.
6. **Мониторинг.** Ping в стиле healthchecks.io: GET при успехе, POST `/fail` при ошибке. Расписание проверки — раз в сутки с запасом. Если `backup` в `docker compose ps` перезапускается, значит в `.env` ошибка: читать `docker compose logs backup`.
7. **Чего не хранить на VPS.** Приватный ключ `age` и единственную копию `.env`.

- [ ] **Step 2: `docs/operations/restore.md`.** Sections:

1. **Что нужно.**
   - архив `pm-….tar.age` из хранилища (`rclone copy <remote>/daily/<имя> .`);
   - файл `pm-backup.key`.
2. **На том же VPS.**
   - `cd deploy && ./restore.sh <архив> <ключ>`, ввести `RESTORE`;
   - сравнить `.env.restored` с `.env`. Если `TOTP_ENCRYPTION_KEY` или `SERVER_SECRET` отличаются, то `mv .env.restored .env && docker compose up -d`.
3. **На новом VPS.**
   - установить Docker и клонировать репозиторий;
   - `./restore.sh --env-only <архив> <ключ>`, затем `mv .env.restored .env`;
   - поправить `PM_DOMAIN`, если домен сменился. WebAuthn-ключи привязаны к домену и на новом домене работать не будут; TOTP и recovery-коды будут работать;
   - `docker compose build`;
   - `./restore.sh <архив> <ключ>`;
   - `docker compose up -d`.
4. **После восстановления.** Клиенты с ревизией новее восстановленной получат полный снимок. Изменения, сделанные после бэкапа, потеряны. Пользователи могут импортировать свой зашифрованный экспорт.
5. **Учебная тревога (раз в квартал).**
   - скачать вчерашний архив;
   - на своей машине с Docker в чистой копии репозитория создать `.env` через `./init.sh`, задать `PM_DOMAIN=localhost` и `ACME_EMAIL`;
   - выполнить шаги «На новом VPS»;
   - войти в веб на `https://localhost` и проверить, что записи читаются.
6. **Что проверяет сервер сам.** По воскресеньям — что дамп разворачивается и совпадает по числу строк. Расшифровку архива сервер не проверяет: ключа на нём нет. Поэтому и нужна учебная тревога.

- [ ] **Step 3: `docs/operations/update.md`.**
   - `cd deploy && ./update.sh`. Скрипт выполняет `git pull`, сборку, бэкап, миграции и перезапуск.
   - Если бэкап упал, обновление останавливается до миграций: исправить причину и запустить скрипт снова.
   - `--no-pull` — для уже обновлённой рабочей копии.
   - Откат: `git checkout <предыдущий тег или коммит> && docker compose build && ./restore.sh <архив, сделанный update.sh> <ключ>`, потому что откат схемы делается только через восстановление.

- [ ] **Step 4: README.**
   - В таблице «Структура» строку `deploy/` заменить на: `| deploy/ | Боевой Docker Compose (Caddy, сервер, PostgreSQL, бэкапы), скрипты init/update/restore; compose для разработки |`.
   - Добавить раздел «Деплой» со ссылками на `docs/operations/install.md`, `restore.md`, `update.md` и одной строкой о `pnpm test:deploy`: полный цикл развёртывания, бэкапа и восстановления, нужен Docker, порт 18443.
   - Предложение про `.env` в конце README заменить ссылкой на `restore.md`.

- [ ] **Step 5: Spec.** Append to the spec:
   - a section `## 10. Уточнения при планировании` with R1–R9 translated to Russian, one paragraph each;
   - `## 11. Отклонения при реализации`, listing any deviations found during Tasks 1–6 (for example the Caddy user note from Task 3 Step 4), or «Нет», if there were none.

   In §2.2 mark `ACME_EMAIL` as required. In §4.3 replace the `restore-out/` wording with a pointer to R2, and in §8 and in `.gitignore` drop `restore-out/`.

- [ ] **Step 6: Full verification**

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e && pnpm test:deploy
```

Expected: everything passes. Report the exact counts, for example web/extension E2E totals and the `roundtrip: ok` line.

- [ ] **Step 7: Commit**

```bash
git add docs README.md
git commit -m "docs: operations guides for install, restore and update; stage 5 spec rulings

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
