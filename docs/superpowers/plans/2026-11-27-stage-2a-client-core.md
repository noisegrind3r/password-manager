# Этап 2a «Клиентское ядро»: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Логика веб-хранилища без UI:
- в `@pm/vault`: генератор паролей и фраз, TOTP-коды, оценка силы, аудит, HIBP;
- новый пакет `@pm/client`: `ApiClient`, `AuthService`, `VaultStore` с синхронизацией, конфликтами, историей паролей и автоблокировкой.

Всё проверяется тестами против настоящего сервера.

**Architecture:**
- `@pm/client` на чистом TypeScript, без React. Зависит от `fetch`, `crypto.subtle` и таймеров через интерфейс `Clock`, поэтому подойдёт и для service worker расширения.
- `VaultStore` — машина состояний `signed-out → locked → unlocked` с неизменяемым снимком для `useSyncExternalStore`. Ключи и расшифрованные данные живут только внутри экземпляра и стираются при блокировке.
- Тесты клиента поднимают настоящий сервер через новый экспорт `@pm/server/testing` (PostgreSQL в Testcontainers плюс `buildApp` на случайном порту).

**Tech Stack:** TypeScript 7.0.2, Vitest 5.1.2, `@zxcvbn-ts/core` 4.3.0, `@zxcvbn-ts/language-common` 4.2.0, `@zxcvbn-ts/language-en` 4.1.2, словарь EFF large wordlist; существующие `@pm/api`, `@pm/crypto`, `@pm/vault`, `@pm/server`.

**Spec:** `docs/superpowers/specs/2026-11-27-web-vault-design.md`, разделы 3–5 и 7.1 (строки `@pm/vault` и `@pm/client`). Основа: `docs/superpowers/specs/2026-11-27-password-manager-design.md`.

**Следующий план:** 2b «Веб-приложение» (UI-кит, экраны, Playwright, браузерный режим `@pm/crypto`). Пишется после завершения 2a по фактическому API `@pm/client`.

## Global Constraints

- Node ≥ 24, pnpm 12.23.0. Версии зависимостей фиксированы точно, как в Tech Stack.
- `src/` пакетов `packages/shared/*` не использует Node-only API (`Buffer`, `node:*`, `process`): в `tsconfig.json` стоит `"types": []`. Тестам Node-типы разрешены через отдельный `tsconfig.test.json`.
- Криптография только через `@pm/crypto`. Исключение — WebCrypto (`crypto.subtle`) для HMAC в TOTP-кодах и SHA-1 в HIBP: оба не секретные примитивы вне иерархии ключей.
- Случайность только через `randomBytes` из `@pm/crypto`. `Math.random` запрещён.
- Мастер-пароль нигде не сохраняется, ни в полях объектов, ни в замыканиях. Производные ключи (`encKey`, `userKey`, `privateKey`) стираются через `wipe()`, как только больше не нужны.
- Своё изменение хранилища **не** сдвигает ревизию синхронизации (`revision`). Её меняет только `sync()`, иначе можно пропустить изменения другого устройства с промежуточной ревизией.
- `@pm/server` в этом плане меняется только добавлением экспорта `./testing`. Поведение API не меняется.
- Перед каждым коммитом: `pnpm format && pnpm lint && pnpm typecheck`. Сообщение коммита заканчивается строкой `Co-Authored-By`, которую задаёт ваша среда, с моделью, реально написавшей код.
- Для тестов `@pm/client` нужен запущенный Docker.

## Review Focus

1. **Две вкладки с одним токеном, одна сменила мастер-пароль.** Вторая при синхронизации должна заблокироваться с причиной `password-changed` и открываться новым паролем, а не падать на расшифровке. Тест: Task 6 (`locks a store that shares the session when the password changes elsewhere`).
2. **Опечатка в коде 2FA.** Начатый вход переживает неверный код, повторная попытка с верным кодом проходит. Тест: Task 5 (`keeps the pending sign-in after a wrong second-factor code`).
3. **Своё изменение между чужими.** Устройство A создаёт запись после того, как B уже создал свою. Следующая синхронизация A должна получить запись B, а не перескочить её. Тест: Task 5 (`own writes do not skip changes made elsewhere`).
4. **Сессию отозвали на сервере, пока хранилище открыто.** Хранилище уходит в `signed-out` и стирает данные, а не остаётся «разблокированным» с ошибками. Тест: Task 5 (`signs out when the session is revoked on the server`).
5. **Сервер временно недоступен.** Ставится `online: false`, кэш цел, следующая успешная синхронизация возвращает `online: true`. Тест: Task 5 (`marks the store offline on network errors and recovers`).

---

## Карта файлов

```
packages/shared/crypto/src/encoding.ts      + wipe()
packages/shared/vault/
  package.json                              + @zxcvbn-ts/*
  src/eff-wordlist.ts                       сгенерированный словарь EFF (7776 слов)
  src/random.ts                             randomInt() — rejection sampling
  src/generator.ts                          generatePassword, generatePassphrase
  src/base32.ts                             base32Decode
  src/totp.ts                               parseTotpSecret, totpNow
  src/strength.ts                           passwordStrength (ленивые словари)
  src/audit.ts                              auditVault
  src/hibp.ts                               hibpCount
apps/server/
  package.json                              + "exports": { "./testing": "./src/testing.ts" }
  src/testing.ts                            startTestDatabase, startTestServer
packages/shared/client/                     новый пакет @pm/client
  src/errors.ts                             ApiError, NetworkError, WrongPasswordError, VaultLockedError, ConflictError
  src/token-store.ts                        TokenStore, memoryTokenStore, localStorageTokenStore
  src/api-client.ts                         createApiClient
  src/auth-service.ts                       AuthService
  src/clock.ts                              Clock, systemClock
  src/vault-records.ts                      VaultItem, VaultFolder, decryptItem/Folder, withPasswordHistory
  src/vault-store.ts                        VaultStore
  src/index.ts
  test/                                     global-setup.ts, setup.ts, helpers.ts, *.test.ts
```

---

### Task 1: `@pm/vault`: генератор паролей и парольных фраз

**Files:**
- Create: `packages/shared/vault/src/eff-wordlist.ts` (генерируется командой), `packages/shared/vault/src/random.ts`, `packages/shared/vault/src/generator.ts`
- Modify: `packages/shared/vault/src/index.ts`
- Test: `packages/shared/vault/test/generator.test.ts`

**Interfaces:**
- Consumes: `randomBytes(n)` из `@pm/crypto`.
- Produces:
  - `randomInt(max): number`;
  - `PasswordOptions`, `DEFAULT_PASSWORD_OPTIONS`, `generatePassword(options?)`;
  - `PassphraseOptions`, `DEFAULT_PASSPHRASE_OPTIONS`, `generatePassphrase(options?)`;
  - `EFF_WORDLIST: readonly string[]`.

- [ ] **Step 1: Сгенерировать словарь EFF**

Скачанный файл кладётся во временную папку и проверяется по SHA-256 до использования. В репозиторий попадает только сгенерированный TS-файл.

Run (Git Bash, из корня репозитория):
```bash
TMP_EFF="$(mktemp -d)"
curl -sSfL -o "$TMP_EFF/eff_large_wordlist.txt" https://www.eff.org/files/2016/07/18/eff_large_wordlist.txt
echo "addd35536511597a02fa0a9ff1e5284677b8883b83e986e43f15a3db996b903e  $TMP_EFF/eff_large_wordlist.txt" | sha256sum -c -
node -e '
const fs = require("node:fs");
const words = fs.readFileSync(process.argv[1], "utf8").trim().split("\n").map((l) => l.split("\t")[1].trim());
if (words.length !== 7776 || new Set(words).size !== 7776 || words.some((w) => !/^[a-z-]+$/.test(w))) throw new Error("unexpected wordlist");
const header = "// EFF Large Wordlist for Passphrases (https://www.eff.org/dice), CC BY 3.0 US.\n// Generated from eff_large_wordlist.txt (sha256 addd3553…903e). Do not edit by hand.\n";
fs.writeFileSync(process.argv[2], header + "export const EFF_WORDLIST: readonly string[] = " + JSON.stringify(words) + ";\n");
' "$TMP_EFF/eff_large_wordlist.txt" packages/shared/vault/src/eff-wordlist.ts
rm -rf "$TMP_EFF"
```
Expected: `eff_large_wordlist.txt: OK`, файл `eff-wordlist.ts` создан. `pnpm format` позже разложит массив по строкам.

- [ ] **Step 2: Написать падающие тесты**

`packages/shared/vault/test/generator.test.ts`:
```ts
import { initCrypto } from "@pm/crypto";
import { beforeAll, describe, expect, test } from "vitest";
import {
  DEFAULT_PASSWORD_OPTIONS,
  EFF_WORDLIST,
  generatePassphrase,
  generatePassword,
  randomInt,
} from "../src/index";

beforeAll(initCrypto);

describe("randomInt", () => {
  test("stays in range and rejects invalid bounds", () => {
    for (let i = 0; i < 1000; i++) {
      const v = randomInt(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
    }
    expect(() => randomInt(0)).toThrow(RangeError);
    expect(() => randomInt(1.5)).toThrow(RangeError);
  });

  test("is not biased (10 000 draws over 10 buckets within 10%)", () => {
    const counts = new Array<number>(10).fill(0);
    for (let i = 0; i < 10_000; i++) {
      const v = randomInt(10);
      counts[v] = (counts[v] ?? 0) + 1;
    }
    for (const c of counts) {
      expect(c).toBeGreaterThan(900);
      expect(c).toBeLessThan(1100);
    }
  });
});

describe("generatePassword", () => {
  test("defaults to 20 characters containing every class", () => {
    const pw = generatePassword();
    expect(pw).toHaveLength(DEFAULT_PASSWORD_OPTIONS.length);
    expect(pw).toMatch(/[a-z]/);
    expect(pw).toMatch(/[A-Z]/);
    expect(pw).toMatch(/[0-9]/);
    expect(pw).toMatch(/[^a-zA-Z0-9]/);
  });

  test("always includes each selected class, even at minimum length", () => {
    for (let i = 0; i < 200; i++) {
      const pw = generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 8 });
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[0-9]/);
      expect(pw).toMatch(/[^a-zA-Z0-9]/);
    }
  });

  test("respects disabled classes and avoidAmbiguous", () => {
    const digitsOnly = generatePassword({
      length: 64,
      lower: false,
      upper: false,
      digits: true,
      symbols: false,
      avoidAmbiguous: true,
    });
    expect(digitsOnly).toMatch(/^[2-9]{64}$/);
    for (let i = 0; i < 50; i++) {
      expect(generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 64, avoidAmbiguous: true })).not.toMatch(
        /[0O1lI|]/,
      );
    }
  });

  test("rejects lengths outside 8..128 and an empty class selection", () => {
    expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 7 })).toThrow(RangeError);
    expect(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 129 })).toThrow(RangeError);
    expect(() =>
      generatePassword({
        length: 20,
        lower: false,
        upper: false,
        digits: false,
        symbols: false,
        avoidAmbiguous: false,
      }),
    ).toThrow(RangeError);
  });
});

describe("generatePassphrase", () => {
  test("uses the 7776-word EFF list", () => {
    expect(EFF_WORDLIST).toHaveLength(7776);
    expect(new Set(EFF_WORDLIST).size).toBe(7776);
    expect(EFF_WORDLIST[0]).toBe("abacus");
  });

  test("defaults to five lowercase dictionary words joined by dashes", () => {
    const words = generatePassphrase().split("-");
    // dictionary words may contain "-" themselves (e.g. "drop-down"), so check membership greedily
    expect(words.length).toBeGreaterThanOrEqual(5);
    const set = new Set(EFF_WORDLIST);
    const phrase = generatePassphrase({ words: 4, separator: " ", capitalize: false, includeNumber: false });
    const parts = phrase.split(" ");
    expect(parts).toHaveLength(4);
    for (const p of parts) expect(set.has(p)).toBe(true);
  });

  test("capitalizes words and appends one digit when asked", () => {
    const phrase = generatePassphrase({ words: 6, separator: ".", capitalize: true, includeNumber: true });
    const parts = phrase.split(".");
    expect(parts).toHaveLength(6);
    for (const p of parts) expect(p[0]).toMatch(/[A-Z]/);
    expect(parts.filter((p) => /\d$/.test(p))).toHaveLength(1);
  });

  test("rejects word counts outside 3..10", () => {
    expect(() => generatePassphrase({ words: 2, separator: "-", capitalize: false, includeNumber: false })).toThrow(
      RangeError,
    );
    expect(() => generatePassphrase({ words: 11, separator: "-", capitalize: false, includeNumber: false })).toThrow(
      RangeError,
    );
  });
});
```

- [ ] **Step 3: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/vault exec vitest run generator`
Expected: FAIL, потому что функции `randomInt`, `generatePassword` и остальные не экспортируются.

- [ ] **Step 4: Реализовать**

`packages/shared/vault/src/random.ts`:
```ts
import { randomBytes } from "@pm/crypto";

const RANGE = 2 ** 32;

/** Uniform integer in [0, max) using rejection sampling over 32-bit values (no modulo bias). */
export function randomInt(max: number): number {
  if (!Number.isInteger(max) || max < 1 || max > RANGE) {
    throw new RangeError("max must be an integer in 1..2^32");
  }
  const limit = Math.floor(RANGE / max) * max;
  for (;;) {
    const bytes = randomBytes(4);
    const value = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
    if (value < limit) return value % max;
  }
}
```

`packages/shared/vault/src/generator.ts`:
```ts
import { EFF_WORDLIST } from "./eff-wordlist";
import { randomInt } from "./random";

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!@#$%^&*()-_=+[]{};:,.?/";
const AMBIGUOUS = new Set("0O1lI|");

export type PasswordOptions = {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
};

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = {
  length: 20,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: false,
};

export type PassphraseOptions = {
  words: number;
  separator: string;
  capitalize: boolean;
  includeNumber: boolean;
};

export const DEFAULT_PASSPHRASE_OPTIONS: PassphraseOptions = {
  words: 5,
  separator: "-",
  capitalize: false,
  includeNumber: false,
};

const pick = (set: string): string => set.charAt(randomInt(set.length));

/** Every selected class appears at least once; positions are shuffled with Fisher–Yates. */
export function generatePassword(options: PasswordOptions = DEFAULT_PASSWORD_OPTIONS): string {
  if (!Number.isInteger(options.length) || options.length < 8 || options.length > 128) {
    throw new RangeError("password length must be 8..128");
  }
  const strip = (set: string) =>
    options.avoidAmbiguous ? [...set].filter((c) => !AMBIGUOUS.has(c)).join("") : set;
  const classes = [
    options.lower ? strip(LOWER) : "",
    options.upper ? strip(UPPER) : "",
    options.digits ? strip(DIGITS) : "",
    options.symbols ? strip(SYMBOLS) : "",
  ].filter((set) => set.length > 0);
  if (classes.length === 0) throw new RangeError("select at least one character class");
  const all = classes.join("");
  const chars = classes.map(pick);
  while (chars.length < options.length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = chars[i] ?? "";
    chars[i] = chars[j] ?? "";
    chars[j] = tmp;
  }
  return chars.join("");
}

export function generatePassphrase(options: PassphraseOptions = DEFAULT_PASSPHRASE_OPTIONS): string {
  if (!Number.isInteger(options.words) || options.words < 3 || options.words > 10) {
    throw new RangeError("passphrase must have 3..10 words");
  }
  const words = Array.from({ length: options.words }, () => {
    const word = EFF_WORDLIST[randomInt(EFF_WORDLIST.length)] ?? "";
    return options.capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : word;
  });
  if (options.includeNumber) {
    const index = randomInt(words.length);
    words[index] = `${words[index] ?? ""}${randomInt(10)}`;
  }
  return words.join(options.separator);
}
```

`packages/shared/vault/src/index.ts`:
```ts
export * from "./eff-wordlist";
export * from "./generator";
export * from "./id";
export * from "./item-crypto";
export * from "./payload";
export * from "./random";
```

- [ ] **Step 5: Запустить тесты**

Run: `pnpm --filter @pm/vault test`
Expected: PASS: все старые тесты и 9 новых из `generator.test.ts`.

- [ ] **Step 6: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add -A
git commit -m "feat(vault): unbiased password and EFF passphrase generators"
```
(к сообщению добавьте строку `Co-Authored-By` из вашей среды)

---

### Task 2: `@pm/vault`: TOTP-коды, оценка силы, аудит, HIBP

**Files:**
- Create: `packages/shared/vault/src/base32.ts`, `src/totp.ts`, `src/strength.ts`, `src/audit.ts`, `src/hibp.ts`
- Modify: `packages/shared/vault/package.json`, `packages/shared/vault/src/index.ts`
- Test: `packages/shared/vault/test/{totp.test.ts,strength-audit.test.ts,hibp.test.ts}`

**Interfaces:**
- Consumes: `ItemPayload` (тот же пакет).
- Produces:
  - `base32Decode(text): Uint8Array<ArrayBuffer>`;
  - `TotpParams = { secret: Uint8Array<ArrayBuffer>; digits: 6 | 8; period: number; algorithm: "SHA-1" | "SHA-256" | "SHA-512" }`;
  - `TotpError`, `parseTotpSecret(input): TotpParams`, `totpNow(params, nowMs): Promise<{ code: string; secondsRemaining: number }>`;
  - `StrengthScore = 0 | 1 | 2 | 3 | 4`, `passwordStrength(password, userInputs?): Promise<StrengthScore>`;
  - `AuditInput = { id; deletedAt: string | null; createdAt: string; payload: ItemPayload }`, `AuditResult = { weak: string[]; reused: string[]; old: string[] }`, `auditVault(items, nowMs): Promise<AuditResult>`;
  - `hibpCount(password, fetchFn?): Promise<number>`.

Base32 здесь повторяет серверную реализацию (около 20 строк). Сервер не зависит от клиентских пакетов, а клиент от серверных, поэтому дублирование через границу доверия осознанное.

- [ ] **Step 1: Добавить зависимости**

В `packages/shared/vault/package.json` в `dependencies` добавить:
```json
    "@zxcvbn-ts/core": "4.3.0",
    "@zxcvbn-ts/language-common": "4.2.0",
    "@zxcvbn-ts/language-en": "4.1.2",
```
Run: `pnpm install`

- [ ] **Step 2: Написать падающие тесты**

`packages/shared/vault/test/totp.test.ts` (векторы RFC 6238, приложение B, проверены на WebCrypto Node 24):
```ts
import { describe, expect, test } from "vitest";
import { base32Decode, parseTotpSecret, TotpError, type TotpParams, totpNow } from "../src/index";

const ascii = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>;
const SEEDS = {
  "SHA-1": ascii("12345678901234567890"),
  "SHA-256": ascii("12345678901234567890123456789012"),
  "SHA-512": ascii("1234567890123456789012345678901234567890123456789012345678901234"),
} as const;
const VECTORS: [number, string, string, string][] = [
  [59, "94287082", "46119246", "90693936"],
  [1111111109, "07081804", "68084774", "25091201"],
  [1234567890, "89005924", "91819424", "93441116"],
  [2000000000, "69279037", "90698825", "38618901"],
];

describe("totpNow", () => {
  test("matches RFC 6238 vectors for SHA-1, SHA-256 and SHA-512", async () => {
    for (const [t, sha1, sha256, sha512] of VECTORS) {
      const at = (algorithm: TotpParams["algorithm"]) =>
        totpNow({ secret: SEEDS[algorithm], digits: 8, period: 30, algorithm }, t * 1000);
      expect((await at("SHA-1")).code).toBe(sha1);
      expect((await at("SHA-256")).code).toBe(sha256);
      expect((await at("SHA-512")).code).toBe(sha512);
    }
  });

  test("reports the seconds left in the current period", async () => {
    const params: TotpParams = { secret: SEEDS["SHA-1"], digits: 6, period: 30, algorithm: "SHA-1" };
    expect((await totpNow(params, 59_000)).secondsRemaining).toBe(1);
    expect((await totpNow(params, 60_000)).secondsRemaining).toBe(30);
    expect((await totpNow(params, 59_000)).code).toBe("287082");
  });
});

describe("parseTotpSecret", () => {
  test("accepts a bare base32 secret with defaults", () => {
    const p = parseTotpSecret(" gezd gnbv gy3t qojq gezd gnbv gy3t qojq ");
    expect(p).toMatchObject({ digits: 6, period: 30, algorithm: "SHA-1" });
    expect(new TextDecoder().decode(p.secret)).toBe("12345678901234567890");
  });

  test("reads digits, period and algorithm from an otpauth URI", () => {
    const p = parseTotpSecret(
      "otpauth://totp/ACME:alice@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ACME&algorithm=SHA256&digits=8&period=60",
    );
    expect(p).toMatchObject({ digits: 8, period: 60, algorithm: "SHA-256" });
  });

  test("rejects garbage, non-TOTP URIs and unsupported parameters", () => {
    for (const bad of [
      "",
      "not base32!",
      "otpauth://hotp/x?secret=GEZDGNBV",
      "otpauth://totp/x",
      "otpauth://totp/x?secret=GEZDGNBV&digits=7",
      "otpauth://totp/x?secret=GEZDGNBV&algorithm=MD5",
      "otpauth://totp/x?secret=GEZDGNBV&period=0",
    ]) {
      expect(() => parseTotpSecret(bad), bad).toThrow(TotpError);
    }
  });

  test("base32Decode rejects invalid characters", () => {
    expect(() => base32Decode("01!")).toThrow(TotpError);
  });
});
```

`packages/shared/vault/test/strength-audit.test.ts`:
```ts
import { describe, expect, test } from "vitest";
import { type AuditInput, auditVault, type ItemPayload, passwordStrength } from "../src/index";

const DAY = 86_400_000;
const NOW = Date.parse("2026-06-01T00:00:00.000Z");

function login(id: string, password: string, extra: Partial<AuditInput> = {}): AuditInput {
  const payload: ItemPayload = {
    schemaVersion: 1,
    type: "login",
    name: `Site ${id}`,
    favorite: false,
    login: { username: `user-${id}`, password, uris: [] },
    passwordHistory: [],
  };
  return { id, deletedAt: null, createdAt: new Date(NOW - DAY).toISOString(), payload, ...extra };
}

describe("passwordStrength", () => {
  test("scores common passwords low and long random ones high", async () => {
    expect(await passwordStrength("password")).toBe(0);
    expect(await passwordStrength("kX9#vL2$qW8!mN4@")).toBe(4);
  });

  test("penalizes passwords built from the user's own inputs", async () => {
    const withInput = await passwordStrength("alicealice2026", ["alice"]);
    const without = await passwordStrength("alicealice2026");
    expect(withInput).toBeLessThanOrEqual(without);
  });
});

describe("auditVault", () => {
  test("finds weak, reused and old passwords among active logins", async () => {
    const result = await auditVault(
      [
        login("a", "password"),
        login("b", "password"),
        login("c", "kX9#vL2$qW8!mN4@"),
        login("d", "Zq7!rT5@wP3#yU1$", { createdAt: new Date(NOW - 400 * DAY).toISOString() }),
        login("e", "password", { deletedAt: new Date(NOW).toISOString() }),
        {
          id: "n",
          deletedAt: null,
          createdAt: new Date(NOW).toISOString(),
          payload: { schemaVersion: 1, type: "note", name: "Note", favorite: false },
        },
      ],
      NOW,
    );
    expect(result.weak.sort()).toEqual(["a", "b"]);
    expect(result.reused.sort()).toEqual(["a", "b"]);
    expect(result.old).toEqual(["d"]);
  });

  test("uses the last password change, not the creation date, for age", async () => {
    const item = login("x", "Zq7!rT5@wP3#yU1$", { createdAt: new Date(NOW - 800 * DAY).toISOString() });
    if (item.payload.type === "login") {
      item.payload.passwordHistory = [
        { password: "older", changedAt: new Date(NOW - 10 * DAY).toISOString() },
      ];
    }
    expect((await auditVault([item], NOW)).old).toEqual([]);
  });
});
```

`packages/shared/vault/test/hibp.test.ts`:
```ts
import { expect, test, vi } from "vitest";
import { hibpCount } from "../src/index";

// SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
const SUFFIX = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";

function mockFetch(body: string, status = 200) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(body, { status }),
  );
}

test("sends only the 5-character prefix with padding and returns the count", async () => {
  const fetchFn = mockFetch(`0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${SUFFIX}:9545824\r\nFFFFF000000000000000000000000000000:0`);
  expect(await hibpCount("password", fetchFn)).toBe(9545824);
  const [url, init] = fetchFn.mock.calls[0] ?? [];
  expect(String(url)).toBe("https://api.pwnedpasswords.com/range/5BAA6");
  expect(new Headers(init?.headers).get("Add-Padding")).toBe("true");
  expect(String(url)).not.toContain(SUFFIX);
});

test("returns 0 when the suffix is absent or only present as padding", async () => {
  expect(await hibpCount("password", mockFetch("0018A45C4D1DEF81644B54AB7F969B88D65:3"))).toBe(0);
  expect(await hibpCount("password", mockFetch(`${SUFFIX}:0`))).toBe(0);
});

test("throws when the service answers with an error", async () => {
  await expect(hibpCount("password", mockFetch("", 503))).rejects.toThrow(/503/);
});
```

- [ ] **Step 3: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/vault exec vitest run totp strength-audit hibp`
Expected: FAIL, экспорты отсутствуют.

- [ ] **Step 4: Реализовать**

`packages/shared/vault/src/base32.ts`:
```ts
import { TotpError } from "./totp-error";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32, case-insensitive, ignoring spaces and padding. */
export function base32Decode(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replace(/[\s=]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) throw new TotpError("secret is not valid base32");
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}
```

`packages/shared/vault/src/totp-error.ts`:
```ts
export class TotpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TotpError";
  }
}
```

`packages/shared/vault/src/totp.ts`:
```ts
import { base32Decode } from "./base32";
import { TotpError } from "./totp-error";

export { TotpError };

export type TotpParams = {
  secret: Uint8Array<ArrayBuffer>;
  digits: 6 | 8;
  period: number;
  algorithm: "SHA-1" | "SHA-256" | "SHA-512";
};

const ALGORITHMS: Record<string, TotpParams["algorithm"]> = {
  SHA1: "SHA-1",
  SHA256: "SHA-256",
  SHA512: "SHA-512",
};

/** Accepts an otpauth://totp/… URI or a bare base32 secret. */
export function parseTotpSecret(input: string): TotpParams {
  const trimmed = input.trim();
  let secretText = trimmed;
  let digits = 6;
  let period = 30;
  let algorithm: TotpParams["algorithm"] = "SHA-1";
  if (/^otpauth:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new TotpError("invalid otpauth URI");
    }
    if (url.host.toLowerCase() !== "totp") throw new TotpError("only TOTP URIs are supported");
    secretText = url.searchParams.get("secret") ?? "";
    digits = Number(url.searchParams.get("digits") ?? "6");
    period = Number(url.searchParams.get("period") ?? "30");
    const algorithmParam = (url.searchParams.get("algorithm") ?? "SHA1").toUpperCase();
    const mapped = ALGORITHMS[algorithmParam];
    if (!mapped) throw new TotpError(`unsupported algorithm ${algorithmParam}`);
    algorithm = mapped;
  }
  if (digits !== 6 && digits !== 8) throw new TotpError("digits must be 6 or 8");
  if (!Number.isInteger(period) || period < 1 || period > 300) {
    throw new TotpError("period must be 1..300 seconds");
  }
  const secret = base32Decode(secretText);
  if (secret.length === 0) throw new TotpError("secret is empty");
  return { secret, digits, period, algorithm };
}

export async function totpNow(
  params: TotpParams,
  nowMs: number,
): Promise<{ code: string; secondsRemaining: number }> {
  const seconds = Math.floor(nowMs / 1000);
  const counter = Math.floor(seconds / params.period);
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter));
  const key = await crypto.subtle.importKey(
    "raw",
    params.secret,
    { name: "HMAC", hash: params.algorithm },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = new DataView(mac.buffer).getUint32(offset) & 0x7fffffff;
  const code = (binary % 10 ** params.digits).toString().padStart(params.digits, "0");
  return { code, secondsRemaining: params.period - (seconds % params.period) };
}
```

`packages/shared/vault/src/strength.ts`:
```ts
import type { ZxcvbnFactory } from "@zxcvbn-ts/core";

export type StrengthScore = 0 | 1 | 2 | 3 | 4;

let factory: Promise<ZxcvbnFactory> | undefined;

/** Dictionaries are large; load them on first use only. */
async function loadFactory(): Promise<ZxcvbnFactory> {
  const [core, common, en] = await Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ]);
  return new core.ZxcvbnFactory({
    dictionary: { ...common.dictionary, ...en.dictionary },
    graphs: common.adjacencyGraphs,
    translations: en.translations,
  });
}

export async function passwordStrength(
  password: string,
  userInputs: string[] = [],
): Promise<StrengthScore> {
  factory ??= loadFactory();
  const zxcvbn = await factory;
  return zxcvbn.check(password, userInputs).score as StrengthScore;
}
```

`packages/shared/vault/src/audit.ts`:
```ts
import type { ItemPayload } from "./payload";
import { passwordStrength } from "./strength";

export type AuditInput = {
  id: string;
  deletedAt: string | null;
  createdAt: string;
  payload: ItemPayload;
};

export type AuditResult = { weak: string[]; reused: string[]; old: string[] };

const OLD_AFTER_MS = 365 * 86_400_000;

/** Only active login items with a password are audited. */
export async function auditVault(items: AuditInput[], nowMs: number): Promise<AuditResult> {
  const logins = items.flatMap((item) => {
    if (item.deletedAt !== null || item.payload.type !== "login") return [];
    const password = item.payload.login.password;
    return password ? [{ item, payload: item.payload, password }] : [];
  });

  const scores = new Map<string, number>();
  const weak: string[] = [];
  for (const { item, payload, password } of logins) {
    const inputs = [payload.name, payload.login.username ?? ""].filter(Boolean);
    const cacheKey = `${password}\u0000${inputs.join("\u0000")}`;
    let score = scores.get(cacheKey);
    if (score === undefined) {
      score = await passwordStrength(password, inputs);
      scores.set(cacheKey, score);
    }
    if (score < 3) weak.push(item.id);
  }

  const byPassword = new Map<string, string[]>();
  for (const { item, password } of logins) {
    byPassword.set(password, [...(byPassword.get(password) ?? []), item.id]);
  }
  const reused = [...byPassword.values()].filter((ids) => ids.length > 1).flat();

  const old = logins
    .filter(({ item, payload }) => {
      const changedAt = payload.passwordHistory[0]?.changedAt ?? item.createdAt;
      return nowMs - Date.parse(changedAt) > OLD_AFTER_MS;
    })
    .map(({ item }) => item.id);

  return { weak, reused, old };
}
```

`packages/shared/vault/src/hibp.ts`:
```ts
const RANGE_URL = "https://api.pwnedpasswords.com/range/";

/**
 * k-anonymity lookup: only the first 5 hex characters of SHA-1(password) leave the device,
 * and padding hides the real size of the response.
 */
export async function hibpCount(
  password: string,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): Promise<number> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password)),
  );
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  const prefix = hex.slice(0, 5);
  const suffix = hex.slice(5);
  const response = await fetchFn(`${RANGE_URL}${prefix}`, { headers: { "Add-Padding": "true" } });
  if (!response.ok) throw new Error(`HIBP request failed with status ${response.status}`);
  for (const line of (await response.text()).split("\n")) {
    const [hashSuffix, count] = line.trim().split(":");
    if (hashSuffix === suffix) return Number(count) || 0;
  }
  return 0;
}
```

`packages/shared/vault/src/index.ts`:
```ts
export * from "./audit";
export * from "./base32";
export * from "./eff-wordlist";
export * from "./generator";
export * from "./hibp";
export * from "./id";
export * from "./item-crypto";
export * from "./payload";
export * from "./random";
export * from "./strength";
export * from "./totp";
```

- [ ] **Step 5: Запустить тесты**

Run: `pnpm --filter @pm/vault test`
Expected: PASS: все тесты пакета, включая 6 из `totp`, 4 из `strength-audit` и 3 из `hibp`.

- [ ] **Step 6: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add -A
git commit -m "feat(vault): TOTP codes, password strength, vault audit and HIBP lookup"
```

---

### Task 3: тестовый сервер, пакет `@pm/client`: ошибки, `TokenStore`, `ApiClient`

**Files:**
- Create: `apps/server/src/testing.ts`; Modify: `apps/server/package.json`
- Create: `packages/shared/client/package.json`, `tsconfig.json`, `tsconfig.test.json`, `vitest.config.ts`
- Create: `packages/shared/client/src/{errors.ts,token-store.ts,api-client.ts,index.ts}`
- Create: `packages/shared/client/test/{global-setup.ts,setup.ts,helpers.ts,api-client.test.ts}`

**Interfaces:**
- Consumes: `buildApp`, `createDb`, `runMigrations`, `createInvite` (сервер); все типы из `@pm/api`.
- Produces (server):
  - `startTestDatabase(): Promise<{ url: string; stop(): Promise<void> }>`;
  - `startTestServer({ databaseUrl, now?, webauthnOrigin? }): Promise<TestServer>`;
  - `TestServer = { url; baseUrl; createInvite(role?): Promise<string>; close(): Promise<void> }`.
- Produces (`@pm/client`):
  - `ApiError { status; code: ErrorCode; extra: Record<string, unknown> }`, `NetworkError`, `isApiError(error, code?)`;
  - `TokenStore`, `memoryTokenStore(initial?)`, `localStorageTokenStore(storage, key?)`;
  - `createApiClient({ baseUrl, tokenStore, fetch? }): ApiClient` с методами из Step 5.

- [ ] **Step 1: Экспорт тестового сервера**

`apps/server/src/testing.ts`:
```ts
import type { AddressInfo } from "node:net";
import type { Role } from "@pm/api";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { sql } from "drizzle-orm";
import { buildApp } from "./app";
import { createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { createInvite } from "./invites";

/** Test-only helpers for other packages (client tests, Playwright). Never imported by main.ts. */

export async function startTestDatabase(): Promise<{ url: string; stop: () => Promise<void> }> {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const url = container.getConnectionUri();
  const { db, close } = createDb(url);
  await runMigrations(db);
  await close();
  return {
    url,
    stop: async () => {
      await container.stop();
    },
  };
}

export type TestServer = {
  /** e.g. http://127.0.0.1:54321 */
  url: string;
  /** url + "/api/v1" */
  baseUrl: string;
  createInvite: (role?: Role) => Promise<string>;
  close: () => Promise<void>;
};

/** Starts the real API on a random port over an emptied database. */
export async function startTestServer(options: {
  databaseUrl: string;
  now?: () => Date;
  webauthnOrigin?: string;
}): Promise<TestServer> {
  const { db, close } = createDb(options.databaseUrl);
  await db.execute(
    sql`TRUNCATE users, invites, instance_settings, security_events RESTART IDENTITY CASCADE`,
  );
  const now = options.now ?? (() => new Date());
  const app = await buildApp({
    db,
    now,
    logger: false,
    config: {
      databaseUrl: options.databaseUrl,
      serverSecret: new Uint8Array(32).fill(1),
      totpKey: new Uint8Array(32).fill(2),
      webauthn: {
        rpId: "localhost",
        rpName: "PM Test",
        origin: options.webauthnOrigin ?? "http://localhost:5173",
      },
      port: 0,
      host: "127.0.0.1",
      trustProxy: false,
    },
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  return {
    url,
    baseUrl: `${url}/api/v1`,
    createInvite: async (role = "user") =>
      (
        await createInvite(
          db,
          { role, email: null, createdBy: null, expiresInHours: 24 },
          now(),
        )
      ).token,
    close: async () => {
      await app.close();
      await close();
    },
  };
}
```

В `apps/server/package.json` добавить поле верхнего уровня:
```json
  "exports": {
    "./testing": "./src/testing.ts"
  },
```

- [ ] **Step 2: Каркас пакета `@pm/client`**

`packages/shared/client/package.json`:
```json
{
  "name": "@pm/client",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc -p . && tsc -p tsconfig.test.json"
  },
  "dependencies": {
    "@pm/api": "workspace:*",
    "@pm/crypto": "workspace:*",
    "@pm/vault": "workspace:*"
  },
  "devDependencies": {
    "@pm/server": "workspace:*"
  }
}
```

`packages/shared/client/tsconfig.json` (только `src`, без Node-типов):
```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2023", "DOM"], "types": [] },
  "include": ["src"]
}
```

`packages/shared/client/tsconfig.test.json` (тесты импортируют серверный код, которому нужны Node-типы):
```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2023", "DOM"], "types": ["node"] },
  "include": ["src", "test", "vitest.config.ts"]
}
```

`packages/shared/client/vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./test/global-setup.ts"],
    setupFiles: ["./test/setup.ts"],
    fileParallelism: false, // all files share one PostgreSQL database
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
```

`packages/shared/client/test/global-setup.ts`:
```ts
import { startTestDatabase } from "@pm/server/testing";
import type { TestProject } from "vitest/node";

export default async function setup(project: TestProject) {
  const database = await startTestDatabase();
  project.provide("databaseUrl", database.url);
  return database.stop;
}

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
```

`packages/shared/client/test/setup.ts`:
```ts
import { initCrypto } from "@pm/crypto";

await initCrypto();
```

`packages/shared/client/test/helpers.ts` (первая версия, Task 4 и 5 её дополнят):
```ts
import { startTestServer, type TestServer } from "@pm/server/testing";
import { afterEach, beforeEach, inject } from "vitest";

export type ServerEnv = {
  server: TestServer;
  /** The server's clock in ms; tests move it to step TOTP periods and re-auth windows. */
  serverClock: { now: number };
};

/** A fresh server (and emptied database) for every test. Read fields lazily inside tests. */
export function useServer(): ServerEnv {
  const env = {} as ServerEnv;
  beforeEach(async () => {
    env.serverClock = { now: Date.parse("2026-06-01T12:00:00.000Z") };
    env.server = await startTestServer({
      databaseUrl: inject("databaseUrl"),
      now: () => new Date(env.serverClock.now),
    });
  });
  afterEach(async () => {
    await env.server.close();
  });
  return env;
}
```

Run: `pnpm install`

- [ ] **Step 3: Написать падающие тесты**

`packages/shared/client/test/api-client.test.ts`:
```ts
import { createAccount, deriveLoginKeys } from "@pm/crypto";
import { describe, expect, test } from "vitest";
import {
  ApiError,
  createApiClient,
  isApiError,
  localStorageTokenStore,
  memoryTokenStore,
  NetworkError,
} from "../src/index";
import { useServer } from "./helpers";

const env = useServer();
const client = (token: string | null = null) => {
  const tokens = memoryTokenStore(token);
  return { tokens, api: createApiClient({ baseUrl: env.server.baseUrl, tokenStore: tokens }) };
};

async function registerAndLogin() {
  const { api, tokens } = client();
  const email = "alice@example.com";
  const { material } = createAccount("correct horse battery staple 1");
  await api.register({ email, ...material, inviteToken: await env.server.createInvite() });
  const pre = await api.prelogin(email);
  const { authKey } = deriveLoginKeys("correct horse battery staple 1", pre.kdfSalt, pre.kdfParams);
  const login = await api.login({ email, authKey, deviceName: "Vitest", deviceType: "web" });
  if (login.status !== "ok") throw new Error("expected ok");
  tokens.set(login.sessionToken);
  return { api, tokens, email };
}

describe("ApiClient", () => {
  test("calls public endpoints without a token and authenticated ones with it", async () => {
    const { api } = await registerAndLogin();
    const account = await api.account();
    expect(account.email).toBe("alice@example.com");
    expect((await api.sync()).full).toBe(true);
  });

  test("maps problem documents to ApiError without the RFC fields in extra", async () => {
    const { api } = client();
    const error = await api
      .login({ email: "ghost@example.com", authKey: btoa("x".repeat(32)), deviceName: "d", deviceType: "web" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, code: "invalid_credentials" });
    expect(isApiError(error, "invalid_credentials")).toBe(true);
    expect(Object.keys((error as ApiError).extra)).not.toContain("code");
  });

  test("clears the stored token when the session has expired", async () => {
    const { api, tokens } = client("not-a-real-token");
    await expect(api.account()).rejects.toMatchObject({ code: "session_expired" });
    expect(tokens.get()).toBeNull();
  });

  test("exposes Retry-After on rate limiting", async () => {
    const { api } = client();
    let limited: unknown;
    for (let i = 0; i < 40 && !limited; i++) {
      await api.prelogin(`probe${i}@example.com`).catch((e: unknown) => {
        limited = e;
      });
    }
    expect(limited).toMatchObject({ status: 429, code: "rate_limited" });
    expect((limited as ApiError).extra.retryAfter).toBeGreaterThan(0);
  });

  test("raises NetworkError when the server is unreachable", async () => {
    const api = createApiClient({
      baseUrl: "http://127.0.0.1:1/api/v1",
      tokenStore: memoryTokenStore(),
    });
    await expect(api.prelogin("a@example.com")).rejects.toBeInstanceOf(NetworkError);
  });

  test("sends If-Match on item updates and returns the server conflict", async () => {
    const { api } = await registerAndLogin();
    const id = crypto.randomUUID();
    const blob = (n: number) => btoa("y".repeat(n));
    const created = await api.createItem({
      id,
      type: "note",
      folderId: null,
      encryptedItemKey: blob(73),
      encryptedData: blob(100),
    });
    const body = { type: "note" as const, folderId: null, encryptedItemKey: blob(73), encryptedData: blob(90) };
    const updated = await api.updateItem(id, created.revision, body);
    expect(updated.revision).toBeGreaterThan(created.revision);
    const stale = await api.updateItem(id, created.revision, body).catch((e: unknown) => e);
    expect(stale).toMatchObject({ code: "conflict" });
    expect((stale as ApiError).extra.current).toMatchObject({ id, revision: updated.revision });
  });
});

describe("TokenStore", () => {
  test("localStorageTokenStore reads, writes and removes its key", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
    const store = localStorageTokenStore(storage);
    expect(store.get()).toBeNull();
    store.set("abc");
    expect(map.get("pm.session")).toBe("abc");
    store.set(null);
    expect(map.has("pm.session")).toBe(false);
  });
});
```

- [ ] **Step 4: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/client test`
Expected: FAIL: `Failed to resolve import "../src/index"`.

- [ ] **Step 5: Реализовать**

`packages/shared/client/src/errors.ts`:
```ts
import type { ErrorCode } from "@pm/api";

/** A problem+json answer from the server. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly extra: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The request never produced an HTTP response (offline, DNS, connection refused). */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super("network request failed", { cause });
    this.name = "NetworkError";
  }
}

export function isApiError(error: unknown, code?: ErrorCode): error is ApiError {
  return error instanceof ApiError && (code === undefined || error.code === code);
}
```

`packages/shared/client/src/token-store.ts`:
```ts
export type TokenStore = {
  get(): string | null;
  set(token: string | null): void;
};

export function memoryTokenStore(initial: string | null = null): TokenStore {
  let token = initial;
  return {
    get: () => token,
    set: (next) => {
      token = next;
    },
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function localStorageTokenStore(storage: StorageLike, key = "pm.session"): TokenStore {
  return {
    get: () => storage.getItem(key),
    set: (token) => {
      if (token === null) storage.removeItem(key);
      else storage.setItem(key, token);
    },
  };
}
```

`packages/shared/client/src/api-client.ts`:
```ts
import type {
  AccountResponse,
  AdminUser,
  BatchCreateItemsResponse,
  ChangePasswordRequest,
  CreatedInvite,
  CreateItemRequest,
  ErrorCode,
  FolderRecord,
  InstanceSettings,
  InviteInfo,
  ItemRecord,
  LoginRequest,
  LoginResponse,
  LoginSuccess,
  PreloginResponse,
  ReauthResponse,
  RecoveryCodesResponse,
  RegisterRequest,
  RegisterResponse,
  Role,
  SecurityEventInfo,
  SessionInfo,
  SyncResponse,
  TotpSetupResponse,
  TwoFactorEnabledResponse,
  TwoFactorRequest,
  UpdateItemRequest,
  UserSettings,
} from "@pm/api";
import { ApiError, NetworkError } from "./errors";
import type { TokenStore } from "./token-store";

export type ApiClientOptions = {
  /** e.g. "/api/v1" in the browser or "http://127.0.0.1:8080/api/v1" */
  baseUrl: string;
  tokenStore: TokenStore;
  fetch?: typeof fetch;
};

type RequestOptions = { body?: unknown; headers?: Record<string, string>; auth?: boolean };

const PROBLEM_FIELDS = new Set(["type", "title", "status", "code"]);
const id = (value: string) => encodeURIComponent(value);

export type ApiClient = ReturnType<typeof createApiClient>;

export function createApiClient(options: ApiClientOptions) {
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function request<T>(method: string, path: string, init: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = { ...init.headers };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const token = options.tokenStore.get();
    if (token && init.auth !== false) headers.authorization = `Bearer ${token}`;

    let response: Response;
    try {
      response = await doFetch(`${options.baseUrl}${path}`, {
        method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch (cause) {
      throw new NetworkError(cause);
    }

    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = undefined;
    }

    if (!response.ok) {
      const problem = (typeof data === "object" && data !== null ? data : {}) as Record<
        string,
        unknown
      >;
      const extra: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(problem)) {
        if (!PROBLEM_FIELDS.has(key)) extra[key] = value;
      }
      const retryAfter = response.headers.get("retry-after");
      if (retryAfter !== null) extra.retryAfter = Number(retryAfter);
      const code = (typeof problem.code === "string" ? problem.code : "internal_error") as ErrorCode;
      const title = typeof problem.title === "string" ? problem.title : response.statusText;
      if (code === "session_expired") options.tokenStore.set(null);
      throw new ApiError(response.status, code, title, extra);
    }
    return data as T;
  }

  return {
    // auth (public)
    prelogin: (email: string) =>
      request<PreloginResponse>("POST", "/auth/prelogin", { body: { email }, auth: false }),
    register: (body: RegisterRequest) =>
      request<RegisterResponse>("POST", "/auth/register", { body, auth: false }),
    login: (body: LoginRequest) =>
      request<LoginResponse>("POST", "/auth/login", { body, auth: false }),
    twoFactor: (body: TwoFactorRequest) =>
      request<LoginSuccess>("POST", "/auth/2fa", { body, auth: false }),

    // session and account
    logout: () => request<void>("POST", "/auth/logout"),
    reauth: (authKey: string) =>
      request<ReauthResponse>("POST", "/account/reauth", { body: { authKey } }),
    reauthTwoFactor: (body: TwoFactorRequest) =>
      request<{ status: "ok" }>("POST", "/account/reauth/2fa", { body }),
    account: () => request<AccountResponse>("GET", "/account"),
    getSettings: () => request<UserSettings>("GET", "/account/settings"),
    updateSettings: (settings: UserSettings) =>
      request<UserSettings>("PUT", "/account/settings", { body: settings }),
    changePassword: (body: ChangePasswordRequest) =>
      request<void>("PUT", "/account/password", { body }),
    deleteAccount: () => request<void>("DELETE", "/account"),
    sessions: () => request<SessionInfo[]>("GET", "/account/sessions"),
    revokeSession: (sessionId: string) =>
      request<void>("DELETE", `/account/sessions/${id(sessionId)}`),
    events: (limit = 100) => request<SecurityEventInfo[]>("GET", `/account/events?limit=${limit}`),
    exportAuth: () => request<void>("POST", "/account/export-auth"),

    // second factors
    totpSetup: () => request<TotpSetupResponse>("POST", "/2fa/totp/setup"),
    totpConfirm: (code: string) =>
      request<TwoFactorEnabledResponse>("POST", "/2fa/totp/confirm", { body: { code } }),
    totpDisable: () => request<void>("DELETE", "/2fa/totp"),
    webauthnOptions: () => request<unknown>("POST", "/2fa/webauthn/options"),
    webauthnVerify: (name: string, attestation: Record<string, unknown>) =>
      request<TwoFactorEnabledResponse>("POST", "/2fa/webauthn/verify", {
        body: { name, attestation },
      }),
    webauthnDelete: (credentialId: string) =>
      request<void>("DELETE", `/2fa/webauthn/${id(credentialId)}`),
    regenerateRecoveryCodes: () =>
      request<RecoveryCodesResponse>("POST", "/2fa/recovery/regenerate"),

    // vault
    sync: (since?: number) =>
      request<SyncResponse>("GET", since === undefined ? "/sync" : `/sync?since=${since}`),
    createItem: (body: CreateItemRequest) => request<ItemRecord>("POST", "/items", { body }),
    batchCreateItems: (items: CreateItemRequest[]) =>
      request<BatchCreateItemsResponse>("POST", "/items/batch", { body: { items } }),
    updateItem: (itemId: string, revision: number, body: UpdateItemRequest) =>
      request<ItemRecord>("PUT", `/items/${id(itemId)}`, {
        body,
        headers: { "if-match": String(revision) },
      }),
    trashItem: (itemId: string) => request<ItemRecord>("DELETE", `/items/${id(itemId)}`),
    restoreItem: (itemId: string) => request<ItemRecord>("POST", `/items/${id(itemId)}/restore`),
    purgeItem: (itemId: string) =>
      request<void>("DELETE", `/items/${id(itemId)}?permanent=true`),
    createFolder: (body: { id: string; encryptedName: string }) =>
      request<FolderRecord>("POST", "/folders", { body }),
    updateFolder: (folderId: string, revision: number, encryptedName: string) =>
      request<FolderRecord>("PUT", `/folders/${id(folderId)}`, {
        body: { encryptedName },
        headers: { "if-match": String(revision) },
      }),
    deleteFolder: (folderId: string) => request<void>("DELETE", `/folders/${id(folderId)}`),

    // admin
    listInvites: () => request<InviteInfo[]>("GET", "/admin/invites"),
    createInvite: (body: { email?: string; role?: Role; expiresInHours?: number }) =>
      request<CreatedInvite>("POST", "/admin/invites", { body }),
    deleteInvite: (inviteId: string) => request<void>("DELETE", `/admin/invites/${id(inviteId)}`),
    listUsers: () => request<AdminUser[]>("GET", "/admin/users"),
    disableUser: (userId: string) => request<void>("POST", `/admin/users/${id(userId)}/disable`),
    enableUser: (userId: string) => request<void>("POST", `/admin/users/${id(userId)}/enable`),
    deleteUser: (userId: string) => request<void>("DELETE", `/admin/users/${id(userId)}`),
    getInstanceSettings: () => request<InstanceSettings>("GET", "/admin/settings"),
    updateInstanceSettings: (settings: InstanceSettings) =>
      request<InstanceSettings>("PUT", "/admin/settings", { body: settings }),
  };
}
```

`packages/shared/client/src/index.ts`:
```ts
export * from "./api-client";
export * from "./errors";
export * from "./token-store";
```

- [ ] **Step 6: Запустить тесты**

Run: `pnpm --filter @pm/client test` и `pnpm --filter @pm/server test`
Expected: PASS: 7 тестов клиента. Серверный набор по-прежнему зелёный: экспорт `./testing` не влияет на сервер.

- [ ] **Step 7: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add -A
git commit -m "feat(client): typed API client, token stores and a shared test server"
```

---

### Task 4: `@pm/client`: `AuthService`

**Files:**
- Create: `packages/shared/client/src/auth-service.ts`
- Modify: `packages/shared/crypto/src/encoding.ts`, `packages/shared/client/src/index.ts`, `packages/shared/client/test/helpers.ts`
- Test: `packages/shared/client/test/auth-service.test.ts`, `packages/shared/crypto/test/aead.test.ts` (дописать один тест)

**Interfaces:**
- Consumes: `createAccount`, `deriveLoginKeys`, `rewrapUserKey` (`@pm/crypto`); `ApiClient`, `TokenStore` (Task 3).
- Produces:
  - `wipe(bytes): void` в `@pm/crypto`;
  - `Device = { name: string; type: DeviceType }`;
  - `TwoFactorSubmission = { method: "totp"; code } | { method: "recovery"; code } | { method: "webauthn"; assertion: Record<string, unknown> }`;
  - `LoginResult = { status: "ok"; encKey } | { status: "two_factor_required"; encKey; challengeToken; methods; webauthnOptions? }`;
  - класс `AuthService(api, tokens)` с методами `register`, `login`, `completeTwoFactor`, `reauth(email, password)`, `reauthTwoFactor`, `changePassword(newPassword, userKey): Promise<string>`, `logout`;
  - test helpers `DEVICE`, `PASSWORD`, `uniqueEmail()`, `enableTotp(api, serverClock)`.

- [ ] **Step 1: `wipe` в `@pm/crypto`**

В конец `packages/shared/crypto/src/encoding.ts` добавить:
```ts
/** Overwrites key material in place; call as soon as a derived key is no longer needed. */
export const wipe = (bytes: Uint8Array): void => lib().memzero(bytes);
```
В `packages/shared/crypto/test/aead.test.ts` внутри `describe` добавить тест (и `wipe` в импорт):
```ts
  test("wipe zeroes a key in place", () => {
    const key = generateKey();
    wipe(key);
    expect(Array.from(key).every((b) => b === 0)).toBe(true);
  });
```

- [ ] **Step 2: Написать падающие тесты**

Добавить в `packages/shared/client/test/helpers.ts` (импорты собрать наверху):
```ts
import { randomUUID } from "node:crypto";
import { parseTotpSecret, totpNow } from "@pm/vault";
import type { ApiClient, Device } from "../src/index";

export const DEVICE: Device = { name: "Vitest", type: "web" };
export const PASSWORD = "correct horse battery staple 1";
export const uniqueEmail = () => `user-${randomUUID()}@example.com`;

/** Enables TOTP for the signed-in user and moves the server clock past the confirmed step. */
export async function enableTotp(
  api: ApiClient,
  serverClock: { now: number },
): Promise<{ secret: string; recoveryCodes: string[] }> {
  const { secret } = await api.totpSetup();
  const params = parseTotpSecret(secret);
  const { code } = await totpNow(params, serverClock.now);
  const { recoveryCodes } = await api.totpConfirm(code);
  serverClock.now += 30_000;
  return { secret, recoveryCodes: recoveryCodes ?? [] };
}

export async function currentCode(secret: string, serverClock: { now: number }): Promise<string> {
  return (await totpNow(parseTotpSecret(secret), serverClock.now)).code;
}
```

`packages/shared/client/test/auth-service.test.ts`:
```ts
import { unlockAccount } from "@pm/crypto";
import { describe, expect, test } from "vitest";
import { AuthService, createApiClient, memoryTokenStore } from "../src/index";
import { currentCode, DEVICE, enableTotp, PASSWORD, uniqueEmail, useServer } from "./helpers";

const env = useServer();

function setup() {
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: env.server.baseUrl, tokenStore: tokens });
  return { tokens, api, auth: new AuthService(api, tokens) };
}

async function registered(auth: AuthService) {
  const email = uniqueEmail();
  await auth.register(email, PASSWORD, await env.server.createInvite());
  return email;
}

describe("AuthService", () => {
  test("registers and logs in without 2FA; the returned encKey unlocks the account", async () => {
    const { auth, api, tokens } = setup();
    const email = await registered(auth);
    const result = await auth.login(email, PASSWORD, DEVICE);
    expect(result.status).toBe("ok");
    expect(tokens.get()).toBeTruthy();
    const { account } = await api.sync();
    expect(() => unlockAccount(result.encKey, account)).not.toThrow();
  });

  test("a wrong password is rejected and stores no token", async () => {
    const { auth, tokens } = setup();
    const email = await registered(auth);
    await expect(auth.login(email, "wrong password entirely", DEVICE)).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect(tokens.get()).toBeNull();
  });

  test("logs in with TOTP and with a recovery code", async () => {
    const { auth, api } = setup();
    const email = await registered(auth);
    await auth.login(email, PASSWORD, DEVICE);
    const { secret, recoveryCodes } = await enableTotp(api, env.serverClock);
    await auth.logout();

    const totp = await auth.login(email, PASSWORD, DEVICE);
    if (totp.status !== "two_factor_required") throw new Error("expected a challenge");
    expect(totp.methods).toEqual(["totp", "recovery"]);
    await auth.completeTwoFactor(totp.challengeToken, {
      method: "totp",
      code: await currentCode(secret, env.serverClock),
    });
    expect((await api.account()).email).toBe(email);
    await auth.logout();

    const recovery = await auth.login(email, PASSWORD, DEVICE);
    if (recovery.status !== "two_factor_required") throw new Error("expected a challenge");
    await auth.completeTwoFactor(recovery.challengeToken, {
      method: "recovery",
      code: recoveryCodes[0] ?? "",
    });
    expect((await api.account()).twoFactor.recoveryCodesRemaining).toBe(9);
  });

  test("re-authenticates after the window expires", async () => {
    const { auth, api } = setup();
    const email = await registered(auth);
    await auth.login(email, PASSWORD, DEVICE);
    env.serverClock.now += 6 * 60_000;
    await expect(api.totpSetup()).rejects.toMatchObject({ code: "reauth_required" });
    expect(await auth.reauth(email, PASSWORD)).toEqual({ status: "ok" });
    await expect(api.totpSetup()).resolves.toMatchObject({ secret: expect.any(String) });
  });

  test("changes the master password", async () => {
    const { auth, api } = setup();
    const email = await registered(auth);
    const login = await auth.login(email, PASSWORD, DEVICE);
    const keys = unlockAccount(login.encKey, (await api.sync()).account);
    const protectedUserKey = await auth.changePassword("a brand new master password", keys.userKey);
    expect((await api.sync()).account.protectedUserKey).toBe(protectedUserKey);
    await auth.logout();
    await expect(auth.login(email, PASSWORD, DEVICE)).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect((await auth.login(email, "a brand new master password", DEVICE)).status).toBe("ok");
  });

  test("logout revokes the server session and clears the token", async () => {
    const { auth, tokens } = setup();
    const email = await registered(auth);
    await auth.login(email, PASSWORD, DEVICE);
    const token = tokens.get();
    await auth.logout();
    expect(tokens.get()).toBeNull();
    const stale = createApiClient({ baseUrl: env.server.baseUrl, tokenStore: memoryTokenStore(token) });
    await expect(stale.account()).rejects.toMatchObject({ code: "session_expired" });
  });
});
```

- [ ] **Step 3: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/client exec vitest run auth-service`
Expected: FAIL: `AuthService` не экспортируется.

- [ ] **Step 4: Реализовать**

`packages/shared/client/src/auth-service.ts`:
```ts
import type {
  DeviceType,
  ReauthResponse,
  RegisterResponse,
  TwoFactorMethod,
} from "@pm/api";
import { createAccount, deriveLoginKeys, rewrapUserKey, wipe } from "@pm/crypto";
import type { ApiClient } from "./api-client";
import type { TokenStore } from "./token-store";

export type Device = { name: string; type: DeviceType };

export type TwoFactorSubmission =
  | { method: "totp"; code: string }
  | { method: "recovery"; code: string }
  | { method: "webauthn"; assertion: Record<string, unknown> };

/** `encKey` unlocks the account; the caller owns it and must wipe it. */
export type LoginResult =
  | { status: "ok"; encKey: Uint8Array }
  | {
      status: "two_factor_required";
      encKey: Uint8Array;
      challengeToken: string;
      methods: TwoFactorMethod[];
      webauthnOptions?: unknown;
    };

/** Stateless apart from the session token kept in the TokenStore. Never stores the password. */
export class AuthService {
  constructor(
    private readonly api: ApiClient,
    private readonly tokens: TokenStore,
  ) {}

  register(email: string, password: string, inviteToken: string): Promise<RegisterResponse> {
    const { material, keys } = createAccount(password);
    wipe(keys.userKey);
    wipe(keys.privateKey);
    return this.api.register({ email, ...material, inviteToken });
  }

  async login(email: string, password: string, device: Device): Promise<LoginResult> {
    const { encKey, authKey } = await this.deriveKeys(email, password);
    try {
      const response = await this.api.login({
        email,
        authKey,
        deviceName: device.name,
        deviceType: device.type,
      });
      if (response.status === "ok") {
        this.tokens.set(response.sessionToken);
        return { status: "ok", encKey };
      }
      return {
        status: "two_factor_required",
        encKey,
        challengeToken: response.challengeToken,
        methods: response.methods,
        ...(response.webauthnOptions === undefined
          ? {}
          : { webauthnOptions: response.webauthnOptions }),
      };
    } catch (error) {
      wipe(encKey);
      throw error;
    }
  }

  async completeTwoFactor(challengeToken: string, submission: TwoFactorSubmission): Promise<void> {
    const response = await this.api.twoFactor({ challengeToken, ...submission });
    this.tokens.set(response.sessionToken);
  }

  async reauth(email: string, password: string): Promise<ReauthResponse> {
    const { encKey, authKey } = await this.deriveKeys(email, password);
    wipe(encKey);
    return this.api.reauth(authKey);
  }

  reauthTwoFactor(challengeToken: string, submission: TwoFactorSubmission) {
    return this.api.reauthTwoFactor({ challengeToken, ...submission });
  }

  /** Re-wraps the existing userKey; items are untouched. Returns the new protectedUserKey. */
  async changePassword(newPassword: string, userKey: Uint8Array): Promise<string> {
    const rewrapped = rewrapUserKey(newPassword, userKey);
    await this.api.changePassword(rewrapped);
    return rewrapped.protectedUserKey;
  }

  async logout(): Promise<void> {
    try {
      if (this.tokens.get()) await this.api.logout();
    } catch {
      // best effort: the local token is dropped regardless
    } finally {
      this.tokens.set(null);
    }
  }

  private async deriveKeys(email: string, password: string) {
    const pre = await this.api.prelogin(email);
    return deriveLoginKeys(password, pre.kdfSalt, pre.kdfParams);
  }
}
```

`packages/shared/client/src/index.ts`:
```ts
export * from "./api-client";
export * from "./auth-service";
export * from "./errors";
export * from "./token-store";
```

- [ ] **Step 5: Запустить тесты**

Run: `pnpm --filter @pm/crypto test && pnpm --filter @pm/client test`
Expected: PASS: в `@pm/crypto` добавился 1 тест, в `@pm/client` 6 новых.

- [ ] **Step 6: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add -A
git commit -m "feat(client): AuthService for registration, login, 2FA, re-auth and password change"
```

---

### Task 5: `@pm/client`: `VaultStore`, ядро (состояния, вход, разблокировка, синхронизация, создание записей)

**Files:**
- Create: `packages/shared/client/src/clock.ts`, `src/vault-records.ts`, `src/vault-store.ts`
- Modify: `packages/shared/client/src/errors.ts`, `src/index.ts`, `test/helpers.ts`
- Test: `packages/shared/client/test/vault-store-core.test.ts`

**Interfaces:**
- Consumes: `AuthService`, `LoginResult`, `TwoFactorSubmission`, `Device` (Task 4); `ApiClient`, `ApiError`, `NetworkError` (Task 3); `unlockAccount`, `deriveLoginKeys`, `CryptoError`, `wipe` (`@pm/crypto`); `sealItem`, `openItem`, `openFolderName`, `uuidv7`, `ItemPayload` (`@pm/vault`).
- Produces:
  - `Clock = { now(); setTimeout(fn, ms); clearTimeout(h); setInterval(fn, ms); clearInterval(h) }`, `systemClock`;
  - `VaultItem`, `VaultFolder`, `decryptItem`, `decryptFolder`, `withPasswordHistory` (в `vault-records.ts`);
  - `WrongPasswordError`, `VaultLockedError`;
  - `LockReason`, `VaultSnapshot`, `SignInResult`;
  - `class VaultStore({ api, auth, tokens, clock?, syncIntervalMs? })` с методами `subscribe`, `getSnapshot`, `signIn`, `completeTwoFactor`, `cancelSignIn`, `unlock`, `lock`, `signOut`, `sync`, `touch`, `onFocus`, `createItem` и публичными полями `api`, `auth`.

  Task 6 добавит остальные изменения.
- Produces (test helpers): `ManualClock`, `makeClient(env, opts?)`, `signedInClient(env, opts?)`.

- [ ] **Step 1: Написать падающие тесты**

Добавить в `packages/shared/client/test/helpers.ts`:
```ts
import {
  AuthService,
  type Clock,
  createApiClient,
  memoryTokenStore,
  type TokenStore,
  VaultStore,
} from "../src/index";

type Timer = { at: number; fn: () => void; every: number | null };

/** Deterministic clock: timers fire only inside advance(). */
export class ManualClock implements Clock {
  private current = Date.parse("2026-06-01T12:00:00.000Z");
  private nextId = 1;
  private readonly timers = new Map<number, Timer>();

  now = (): number => this.current;
  setTimeout = (fn: () => void, ms: number): unknown => this.add(fn, ms, null);
  clearTimeout = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };
  setInterval = (fn: () => void, ms: number): unknown => this.add(fn, ms, ms);
  clearInterval = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      let nextKey: number | null = null;
      let next: Timer | null = null;
      for (const [key, timer] of this.timers) {
        if (timer.at <= target && (next === null || timer.at < next.at)) {
          nextKey = key;
          next = timer;
        }
      }
      if (next === null || nextKey === null) break;
      this.current = next.at;
      if (next.every === null) this.timers.delete(nextKey);
      else next.at += next.every;
      next.fn();
    }
    this.current = target;
  }

  private add(fn: () => void, ms: number, every: number | null): number {
    const key = this.nextId++;
    this.timers.set(key, { at: this.current + ms, fn, every });
    return key;
  }
}

export type TestClient = {
  tokens: TokenStore;
  api: ReturnType<typeof createApiClient>;
  auth: AuthService;
  store: VaultStore;
  clock: ManualClock;
};

export function makeClient(
  env: ServerEnv,
  opts: { tokens?: TokenStore; fetch?: typeof fetch } = {},
): TestClient {
  const tokens = opts.tokens ?? memoryTokenStore();
  const api = createApiClient({ baseUrl: env.server.baseUrl, tokenStore: tokens, fetch: opts.fetch });
  const auth = new AuthService(api, tokens);
  const clock = new ManualClock();
  return { tokens, api, auth, clock, store: new VaultStore({ api, auth, tokens, clock }) };
}

/** Registers a fresh user and signs a new client in (unlocked). */
export async function signedInClient(
  env: ServerEnv,
  opts: { email?: string; password?: string; register?: boolean; tokens?: TokenStore; fetch?: typeof fetch } = {},
): Promise<TestClient & { email: string; password: string }> {
  const email = opts.email ?? uniqueEmail();
  const password = opts.password ?? PASSWORD;
  const client = makeClient(env, opts);
  if (opts.register !== false) {
    await client.auth.register(email, password, await env.server.createInvite());
  }
  const result = await client.store.signIn(email, password, DEVICE);
  if (result.status !== "ok") throw new Error("expected sign-in without 2FA");
  return { ...client, email, password };
}

export function loginPayload(name: string, password = "s3cret!"): import("@pm/vault").ItemPayload {
  return {
    schemaVersion: 1,
    type: "login",
    name,
    favorite: false,
    login: { username: "alice", password, uris: [{ uri: "https://example.com", match: "domain" }] },
    passwordHistory: [],
  };
}
```
`packages/shared/client/test/vault-store-core.test.ts`:
```ts
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vitest";
import { memoryTokenStore, VaultLockedError, WrongPasswordError } from "../src/index";
import {
  currentCode,
  DEVICE,
  enableTotp,
  loginPayload,
  makeClient,
  signedInClient,
  useServer,
} from "./helpers";

const env = useServer();
const unlocked = (snapshot: ReturnType<import("../src/index").VaultStore["getSnapshot"]>) => {
  if (snapshot.state !== "unlocked") throw new Error(`expected unlocked, got ${snapshot.state}`);
  return snapshot;
};

describe("VaultStore states", () => {
  test("starts signed-out without a token and locked with one", () => {
    expect(makeClient(env).store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(makeClient(env, { tokens: memoryTokenStore("t") }).store.getSnapshot()).toEqual({
      state: "locked",
    });
  });

  test("signIn unlocks and notifies subscribers", async () => {
    const client = makeClient(env);
    let notified = 0;
    client.store.subscribe(() => {
      notified += 1;
    });
    const email = "alice@example.com";
    await client.auth.register(email, "correct horse battery staple 1", await env.server.createInvite());
    expect((await client.store.signIn(email, "correct horse battery staple 1", DEVICE)).status).toBe("ok");
    const snap = unlocked(client.store.getSnapshot());
    expect(snap).toMatchObject({ email, role: "user", items: [], folders: [], online: true });
    expect(notified).toBeGreaterThan(0);
  });

  test("lock forgets the vault; unlock with the right password restores it", async () => {
    const client = await signedInClient(env);
    await client.store.createItem(loginPayload("Mail"));
    client.store.lock();
    expect(client.store.getSnapshot()).toEqual({ state: "locked", reason: "manual" });
    await expect(client.store.createItem(loginPayload("x"))).rejects.toBeInstanceOf(VaultLockedError);
    await expect(client.store.unlock("not the password")).rejects.toBeInstanceOf(WrongPasswordError);
    expect(client.store.getSnapshot().state).toBe("locked");
    await client.store.unlock(client.password);
    const snap = unlocked(client.store.getSnapshot());
    expect(snap.items.map((i) => (i.status === "ok" ? i.payload.name : null))).toEqual(["Mail"]);
  });

  test("a new store over the same token (page reload) starts locked and unlocks", async () => {
    const first = await signedInClient(env);
    const reloaded = makeClient(env, { tokens: first.tokens });
    expect(reloaded.store.getSnapshot().state).toBe("locked");
    await reloaded.store.unlock(first.password);
    expect(reloaded.store.getSnapshot().state).toBe("unlocked");
  });

  test("signOut revokes the session and forgets everything", async () => {
    const client = await signedInClient(env);
    await client.store.signOut();
    expect(client.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(client.tokens.get()).toBeNull();
  });
});

describe("sign-in with a second factor", () => {
  test("keeps the pending sign-in after a wrong second-factor code", async () => {
    const setupClient = await signedInClient(env);
    const { secret } = await enableTotp(setupClient.api, env.serverClock);
    const client = makeClient(env);
    const result = await client.store.signIn(setupClient.email, setupClient.password, DEVICE);
    if (result.status !== "two_factor_required") throw new Error("expected 2FA");
    expect(client.store.getSnapshot().state).toBe("signed-out");
    const good = await currentCode(secret, env.serverClock);
    const bad = good === "000000" ? "111111" : "000000";
    await expect(
      client.store.completeTwoFactor(result.challengeToken, { method: "totp", code: bad }),
    ).rejects.toMatchObject({ code: "invalid_two_factor" });
    await client.store.completeTwoFactor(result.challengeToken, { method: "totp", code: good });
    expect(client.store.getSnapshot().state).toBe("unlocked");
  });
});

describe("synchronisation", () => {
  test("picks up items created on another device", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    await b.store.createItem(loginPayload("From B"));
    await a.store.sync();
    const names = unlocked(a.store.getSnapshot()).items.map((i) =>
      i.status === "ok" ? i.payload.name : null,
    );
    expect(names).toEqual(["From B"]);
  });

  test("own writes do not skip changes made elsewhere", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    await b.store.createItem(loginPayload("B first"));
    await a.store.createItem(loginPayload("A second"));
    expect(unlocked(a.store.getSnapshot()).revision).toBe(0);
    await a.store.sync();
    const names = unlocked(a.store.getSnapshot())
      .items.map((i) => (i.status === "ok" ? i.payload.name : ""))
      .sort();
    expect(names).toEqual(["A second", "B first"]);
    expect(unlocked(a.store.getSnapshot()).revision).toBe(2);
  });

  test("periodic sync runs every 5 minutes while unlocked", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    await b.store.createItem(loginPayload("Later"));
    a.clock.advance(5 * 60_000);
    await waitFor(() => unlocked(a.store.getSnapshot()).items.length === 1);
  });

  test("marks the store offline on network errors and recovers", async () => {
    let offline = false;
    const flakyFetch: typeof fetch = (input, init) =>
      offline ? Promise.reject(new TypeError("offline")) : fetch(input, init);
    const a = await signedInClient(env, { fetch: flakyFetch });
    await a.store.createItem(loginPayload("Kept"));
    offline = true;
    await a.store.sync();
    expect(unlocked(a.store.getSnapshot())).toMatchObject({ online: false });
    expect(unlocked(a.store.getSnapshot()).items).toHaveLength(1);
    offline = false;
    await a.store.sync();
    expect(unlocked(a.store.getSnapshot()).online).toBe(true);
  });

  test("signs out when the session is revoked on the server", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const sessions = await b.api.sessions();
    const other = sessions.find((s) => !s.current);
    await b.api.revokeSession(other?.id ?? "");
    await expect(a.store.sync()).rejects.toMatchObject({ code: "session_expired" });
    expect(a.store.getSnapshot()).toEqual({ state: "signed-out" });
    expect(a.tokens.get()).toBeNull();
  });

  test("an item that cannot be decrypted is shown as corrupt without breaking the rest", async () => {
    const a = await signedInClient(env);
    await a.store.createItem(loginPayload("Fine"));
    const blob = (n: number) => randomBytes(n).toString("base64");
    await a.api.createItem({
      id: crypto.randomUUID(),
      type: "login",
      folderId: null,
      encryptedItemKey: blob(73),
      encryptedData: blob(200),
    });
    await a.store.sync();
    const statuses = unlocked(a.store.getSnapshot()).items.map((i) => i.status).sort();
    expect(statuses).toEqual(["corrupt", "ok"]);
  });
});

describe("auto-lock", () => {
  test("locks after the configured idle time; touch() postpones it", async () => {
    const a = await signedInClient(env);
    a.clock.advance(14 * 60_000);
    a.store.touch();
    a.clock.advance(14 * 60_000);
    expect(a.store.getSnapshot().state).toBe("unlocked");
    a.clock.advance(2 * 60_000);
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "timeout" });
  });
});

/** Polls until the condition holds (async sync started by a timer). */
async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error("condition not met in time");
    await new Promise((r) => setTimeout(r, 20));
  }
}
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/client exec vitest run vault-store-core`
Expected: FAIL: `VaultStore` не экспортируется.

- [ ] **Step 3: Реализовать**

`packages/shared/client/src/clock.ts`:
```ts
/** Time source and timers; injected so tests can control them. */
export type Clock = {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
};

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
};
```

`packages/shared/client/src/vault-records.ts`:
```ts
import type { FolderRecord, ItemRecord, ItemType } from "@pm/api";
import type { AccountKeys } from "@pm/crypto";
import { type ItemPayload, openFolderName, openItem } from "@pm/vault";

type Meta = {
  id: string;
  type: ItemType;
  folderId: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type VaultItem = (Meta & { status: "ok"; payload: ItemPayload }) | (Meta & { status: "corrupt" });

export type VaultFolder = {
  id: string;
  /** null when the name cannot be decrypted */
  name: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

function meta(record: ItemRecord): Meta {
  return {
    id: record.id,
    type: record.type,
    folderId: record.folderId,
    revision: record.revision,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
}

export function decryptItem(keys: AccountKeys, userId: string, record: ItemRecord): VaultItem {
  try {
    return { ...meta(record), status: "ok", payload: openItem(keys.userKey, userId, record) };
  } catch {
    return { ...meta(record), status: "corrupt" };
  }
}

export function decryptFolder(keys: AccountKeys, userId: string, record: FolderRecord): VaultFolder {
  let name: string | null;
  try {
    name = openFolderName(keys.userKey, userId, record.id, record.encryptedName);
  } catch {
    name = null;
  }
  return {
    id: record.id,
    name,
    revision: record.revision,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt,
  };
}

const HISTORY_LIMIT = 10;

/** When a login's password changes, the old one goes to the front of passwordHistory. */
export function withPasswordHistory(
  previous: VaultItem | undefined,
  next: ItemPayload,
  nowIso: string,
): ItemPayload {
  if (previous?.status !== "ok" || previous.payload.type !== "login" || next.type !== "login") {
    return next;
  }
  const oldPassword = previous.payload.login.password;
  if (!oldPassword || oldPassword === next.login.password) return next;
  return {
    ...next,
    passwordHistory: [{ password: oldPassword, changedAt: nowIso }, ...next.passwordHistory].slice(
      0,
      HISTORY_LIMIT,
    ),
  };
}
```

В `packages/shared/client/src/errors.ts` добавить:
```ts
export class WrongPasswordError extends Error {
  constructor() {
    super("the master password is not correct");
    this.name = "WrongPasswordError";
  }
}

export class VaultLockedError extends Error {
  constructor() {
    super("the vault is locked");
    this.name = "VaultLockedError";
  }
}
```

`packages/shared/client/src/vault-store.ts`:
```ts
import type {
  ItemRecord,
  Role,
  SyncAccount,
  SyncResponse,
  TwoFactorMethod,
  UserSettings,
} from "@pm/api";
import { type AccountKeys, CryptoError, deriveLoginKeys, unlockAccount, wipe } from "@pm/crypto";
import { type ItemPayload, sealItem, uuidv7 } from "@pm/vault";
import type { ApiClient } from "./api-client";
import type { AuthService, Device, TwoFactorSubmission } from "./auth-service";
import { type Clock, systemClock } from "./clock";
import { ApiError, NetworkError, VaultLockedError, WrongPasswordError } from "./errors";
import type { TokenStore } from "./token-store";
import { decryptFolder, decryptItem, type VaultFolder, type VaultItem } from "./vault-records";

export type LockReason = "timeout" | "manual" | "password-changed";

export type VaultSnapshot =
  | { state: "signed-out" }
  | { state: "locked"; reason?: LockReason }
  | {
      state: "unlocked";
      userId: string;
      email: string;
      role: Role;
      settings: UserSettings;
      revision: number;
      items: VaultItem[];
      folders: VaultFolder[];
      online: boolean;
    };

export type SignInResult =
  | { status: "ok" }
  | {
      status: "two_factor_required";
      challengeToken: string;
      methods: TwoFactorMethod[];
      webauthnOptions?: unknown;
    };

export type VaultStoreOptions = {
  api: ApiClient;
  auth: AuthService;
  tokens: TokenStore;
  clock?: Clock;
  syncIntervalMs?: number;
};

/** Everything that exists only while unlocked. Mutated in place, published as snapshots. */
type Session = {
  userId: string;
  email: string;
  role: Role;
  settings: UserSettings;
  keys: AccountKeys;
  protectedUserKey: string;
  revision: number;
  items: Map<string, VaultItem>;
  folders: Map<string, VaultFolder>;
  online: boolean;
};

export class VaultStore {
  readonly api: ApiClient;
  readonly auth: AuthService;
  protected readonly tokens: TokenStore;
  protected readonly clock: Clock;
  private readonly syncIntervalMs: number;
  private snapshot: VaultSnapshot;
  private readonly listeners = new Set<() => void>();
  protected session: Session | null = null;
  private pendingEncKey: Uint8Array | null = null;
  private lockTimer: unknown = null;
  private syncTimer: unknown = null;
  private syncing: Promise<void> | null = null;

  constructor(options: VaultStoreOptions) {
    this.api = options.api;
    this.auth = options.auth;
    this.tokens = options.tokens;
    this.clock = options.clock ?? systemClock;
    this.syncIntervalMs = options.syncIntervalMs ?? 5 * 60_000;
    this.snapshot = options.tokens.get() ? { state: "locked" } : { state: "signed-out" };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): VaultSnapshot => this.snapshot;

  // --- signing in and unlocking -------------------------------------------------------------

  async signIn(email: string, password: string, device: Device): Promise<SignInResult> {
    this.discardPending();
    const result = await this.auth.login(email, password, device);
    if (result.status === "ok") {
      await this.open(() => result.encKey);
      return { status: "ok" };
    }
    this.pendingEncKey = result.encKey;
    return {
      status: "two_factor_required",
      challengeToken: result.challengeToken,
      methods: result.methods,
      ...(result.webauthnOptions === undefined ? {} : { webauthnOptions: result.webauthnOptions }),
    };
  }

  /** A wrong code keeps the pending sign-in, so the user can retry. */
  async completeTwoFactor(challengeToken: string, submission: TwoFactorSubmission): Promise<void> {
    const encKey = this.pendingEncKey;
    if (!encKey) throw new Error("no sign-in is in progress");
    await this.auth.completeTwoFactor(challengeToken, submission);
    this.pendingEncKey = null;
    await this.open(() => encKey);
  }

  cancelSignIn(): void {
    this.discardPending();
  }

  async unlock(password: string): Promise<void> {
    if (this.snapshot.state !== "locked") throw new Error("the vault is not locked");
    await this.open(
      (account) => deriveLoginKeys(password, account.kdfSalt, account.kdfParams).encKey,
    );
  }

  lock(reason: LockReason = "manual"): void {
    this.discardPending();
    if (!this.session) return;
    this.closeSession();
    this.setSnapshot({ state: "locked", reason });
  }

  async signOut(): Promise<void> {
    this.discardPending();
    this.closeSession();
    await this.auth.logout();
    this.setSnapshot({ state: "signed-out" });
  }

  // --- synchronisation ----------------------------------------------------------------------

  /** Concurrent calls share one request. Network failures only flip `online`. */
  sync(): Promise<void> {
    const session = this.session;
    if (!session) return Promise.resolve();
    if (this.syncing) return this.syncing;
    this.syncing = this.runSync(session).finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  touch(): void {
    if (this.session) this.armLockTimer();
  }

  onFocus(): void {
    if (this.session) void this.sync().catch(() => {});
  }

  // --- changes ------------------------------------------------------------------------------

  async createItem(payload: ItemPayload, folderId: string | null = null): Promise<VaultItem> {
    const session = this.requireSession();
    const id = uuidv7(this.clock.now());
    const sealed = sealItem(session.keys.userKey, session.userId, id, payload);
    const record = await this.call(() => this.api.createItem({ ...sealed, folderId }));
    return this.applyItem(session, record);
  }

  // --- internals ----------------------------------------------------------------------------

  protected requireSession(): Session {
    if (!this.session) throw new VaultLockedError();
    return this.session;
  }

  /** Runs an API call; an expired session signs the store out before the error propagates. */
  protected async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      this.handleAuthFailure(error);
      throw error;
    }
  }

  protected applyItem(session: Session, record: ItemRecord): VaultItem {
    const item = decryptItem(session.keys, session.userId, record);
    if (this.session === session) {
      session.items.set(item.id, item);
      this.publish();
    }
    return item;
  }

  protected publish(): void {
    const s = this.session;
    if (!s) return;
    this.setSnapshot({
      state: "unlocked",
      userId: s.userId,
      email: s.email,
      role: s.role,
      settings: s.settings,
      revision: s.revision,
      items: [...s.items.values()],
      folders: [...s.folders.values()],
      online: s.online,
    });
  }

  protected armLockTimer(): void {
    if (this.lockTimer !== null) this.clock.clearTimeout(this.lockTimer);
    this.lockTimer = null;
    const session = this.session;
    if (!session) return;
    this.lockTimer = this.clock.setTimeout(
      () => this.lock("timeout"),
      session.settings.lockTimeoutMinutes * 60_000,
    );
  }

  protected handleAuthFailure(error: unknown): void {
    if (error instanceof ApiError && error.code === "session_expired") {
      this.discardPending();
      this.closeSession();
      this.setSnapshot({ state: "signed-out" });
    }
  }

  private async open(deriveEncKey: (account: SyncAccount) => Uint8Array): Promise<void> {
    let account: Awaited<ReturnType<ApiClient["account"]>>;
    let sync: SyncResponse;
    try {
      [account, sync] = await Promise.all([this.api.account(), this.api.sync()]);
    } catch (error) {
      this.handleAuthFailure(error);
      if (this.snapshot.state === "signed-out" && this.tokens.get()) {
        this.setSnapshot({ state: "locked" });
      }
      throw error;
    }
    const encKey = deriveEncKey(sync.account);
    let keys: AccountKeys;
    try {
      keys = unlockAccount(encKey, sync.account);
    } catch (error) {
      if (this.snapshot.state === "signed-out" && this.tokens.get()) {
        this.setSnapshot({ state: "locked" });
      }
      if (error instanceof CryptoError) throw new WrongPasswordError();
      throw error;
    } finally {
      wipe(encKey);
    }
    this.session = {
      userId: account.userId,
      email: account.email,
      role: account.role,
      settings: sync.account.settings,
      keys,
      protectedUserKey: sync.account.protectedUserKey,
      revision: sync.revision,
      items: new Map(sync.items.map((r) => [r.id, decryptItem(keys, account.userId, r)])),
      folders: new Map(sync.folders.map((r) => [r.id, decryptFolder(keys, account.userId, r)])),
      online: true,
    };
    this.armLockTimer();
    this.syncTimer = this.clock.setInterval(() => {
      void this.sync().catch(() => {});
    }, this.syncIntervalMs);
    this.publish();
  }

  private async runSync(session: Session): Promise<void> {
    let response: SyncResponse;
    try {
      response = await this.api.sync(session.revision);
    } catch (error) {
      if (error instanceof NetworkError) {
        if (this.session === session && session.online) {
          session.online = false;
          this.publish();
        }
        return;
      }
      this.handleAuthFailure(error);
      throw error;
    }
    if (this.session !== session) return;
    if (response.account.protectedUserKey !== session.protectedUserKey) {
      this.lock("password-changed");
      return;
    }
    if (response.full) {
      session.items = new Map();
      session.folders = new Map();
    }
    for (const r of response.items) {
      session.items.set(r.id, decryptItem(session.keys, session.userId, r));
    }
    for (const r of response.folders) {
      session.folders.set(r.id, decryptFolder(session.keys, session.userId, r));
    }
    const timeoutChanged =
      response.account.settings.lockTimeoutMinutes !== session.settings.lockTimeoutMinutes;
    session.settings = response.account.settings;
    session.revision = response.revision;
    session.online = true;
    if (timeoutChanged) this.armLockTimer();
    this.publish();
  }

  private closeSession(): void {
    const session = this.session;
    if (!session) return;
    wipe(session.keys.userKey);
    wipe(session.keys.privateKey);
    this.session = null;
    if (this.lockTimer !== null) this.clock.clearTimeout(this.lockTimer);
    if (this.syncTimer !== null) this.clock.clearInterval(this.syncTimer);
    this.lockTimer = null;
    this.syncTimer = null;
  }

  private discardPending(): void {
    if (this.pendingEncKey) wipe(this.pendingEncKey);
    this.pendingEncKey = null;
  }

  private setSnapshot(next: VaultSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
```

`packages/shared/client/src/index.ts`:
```ts
export * from "./api-client";
export * from "./auth-service";
export * from "./clock";
export * from "./errors";
export * from "./token-store";
export * from "./vault-records";
export * from "./vault-store";
```

- [ ] **Step 4: Запустить тесты**

Run: `pnpm --filter @pm/client test`
Expected: PASS: 13 новых тестов `vault-store-core` и все предыдущие.

- [ ] **Step 5: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add -A
git commit -m "feat(client): VaultStore states, sign-in, unlock, sync and auto-lock"
```

---

### Task 6: `@pm/client`: `VaultStore`, изменения (правка, история, конфликты, корзина, папки, импорт, настройки, reauth, смена пароля, удаление аккаунта)

**Files:**
- Modify: `packages/shared/client/src/vault-store.ts`, `packages/shared/client/src/errors.ts`
- Test: `packages/shared/client/test/vault-store-changes.test.ts`

**Interfaces:**
- Consumes: всё из Task 5; `withPasswordHistory`, `decryptItem`, `decryptFolder` (`vault-records.ts`); `sealFolderName` (`@pm/vault`); `MAX_BATCH_ITEMS` (`@pm/api`).
- Produces (`ConflictError` в `errors.ts`):
  - `ItemConflict = { kind: "item"; id; mine: { payload; folderId }; theirs: VaultItem; theirsRecord: ItemRecord }`;
  - `FolderConflict = { kind: "folder"; id; mine: { name }; theirs: VaultFolder; theirsRecord: FolderRecord }`;
  - `class ConflictError { conflict: ItemConflict | FolderConflict }`.
- Produces (новые методы `VaultStore`):
  - `updateItem(id, payload, folderId): Promise<VaultItem>`;
  - `trashItem(id)`, `restoreItem(id)`, `purgeItem(id): Promise<void>`;
  - `createFolder(name): Promise<VaultFolder>`, `renameFolder(id, name)`, `deleteFolder(id): Promise<void>`;
  - `importItems(entries: { payload; folderId }[]): Promise<VaultItem[]>`;
  - `resolveConflict(error, "mine" | "theirs")`;
  - `updateSettings(settings)`;
  - `reauth(password)`, `reauthTwoFactor(challengeToken, submission)`;
  - `changePassword(newPassword)`, `deleteAccount()`.

- [ ] **Step 1: Написать падающие тесты**

`packages/shared/client/test/vault-store-changes.test.ts`:
```ts
import { describe, expect, test } from "vitest";
import { ConflictError, VaultLockedError } from "../src/index";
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
    expect(payloadOf(item).type === "login" && payloadOf(item).passwordHistory).toEqual([]);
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
    expect((error as ConflictError).conflict).toMatchObject({ kind: "folder", theirs: { name: "Job" } });
    await a.store.deleteFolder(folder.id);
    const snap = unlocked(a.store);
    expect(snap.items.find((i) => i.id === item.id)?.folderId).toBeNull();
    expect(snap.folders.find((f) => f.id === folder.id)?.deletedAt).not.toBeNull();
  });
});

describe("import", () => {
  test("imports several items in one batch and refuses more than the server limit", async () => {
    const a = await signedInClient(env);
    const imported = await a.store.importItems([
      { payload: loginPayload("One"), folderId: null },
      { payload: loginPayload("Two"), folderId: null },
      { payload: { schemaVersion: 1, type: "note", name: "Three", favorite: false }, folderId: null },
    ]);
    expect(imported).toHaveLength(3);
    expect(unlocked(a.store).items).toHaveLength(3);
    const tooMany = Array.from({ length: 5001 }, () => ({ payload: loginPayload("x"), folderId: null }));
    await expect(a.store.importItems(tooMany)).rejects.toBeInstanceOf(RangeError);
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
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/client exec vitest run vault-store-changes`
Expected: FAIL: `ConflictError` не экспортируется, методов нет.

- [ ] **Step 3: Реализовать**

В `packages/shared/client/src/errors.ts` добавить (и импорт типов наверху):
```ts
import type { FolderRecord, ItemRecord } from "@pm/api";
import type { ItemPayload } from "@pm/vault";
import type { VaultFolder, VaultItem } from "./vault-records";

export type ItemConflict = {
  kind: "item";
  id: string;
  mine: { payload: ItemPayload; folderId: string | null };
  theirs: VaultItem;
  theirsRecord: ItemRecord;
};

export type FolderConflict = {
  kind: "folder";
  id: string;
  mine: { name: string };
  theirs: VaultFolder;
  theirsRecord: FolderRecord;
};

/** The object was changed on another device; resolve with VaultStore.resolveConflict(). */
export class ConflictError extends Error {
  constructor(readonly conflict: ItemConflict | FolderConflict) {
    super(`${conflict.kind} ${conflict.id} was changed on another device`);
    this.name = "ConflictError";
  }
}
```

В `packages/shared/client/src/vault-store.ts`:

1. Расширить импорты:
```ts
import { type FolderRecord, MAX_BATCH_ITEMS, type ReauthResponse } from "@pm/api";
import { sealFolderName } from "@pm/vault";
import { ConflictError } from "./errors";
import { withPasswordHistory } from "./vault-records";
```
(объединить с существующими импортами из тех же модулей; `MAX_BATCH_ITEMS` импортируется как значение)

2. Добавить в класс после `createItem`:
```ts
  async updateItem(id: string, payload: ItemPayload, folderId: string | null): Promise<VaultItem> {
    const session = this.requireSession();
    const current = session.items.get(id);
    if (!current) throw new Error(`unknown item ${id}`);
    const next = withPasswordHistory(current, payload, new Date(this.clock.now()).toISOString());
    return this.putItem(session, id, current.revision, next, folderId);
  }

  async trashItem(id: string): Promise<VaultItem> {
    const session = this.requireSession();
    return this.applyItem(session, await this.call(() => this.api.trashItem(id)));
  }

  async restoreItem(id: string): Promise<VaultItem> {
    const session = this.requireSession();
    return this.applyItem(session, await this.call(() => this.api.restoreItem(id)));
  }

  async purgeItem(id: string): Promise<void> {
    const session = this.requireSession();
    await this.call(() => this.api.purgeItem(id));
    if (this.session === session) {
      session.items.delete(id);
      this.publish();
    }
  }

  async createFolder(name: string): Promise<VaultFolder> {
    const session = this.requireSession();
    const id = uuidv7(this.clock.now());
    const encryptedName = sealFolderName(session.keys.userKey, session.userId, id, name);
    const record = await this.call(() => this.api.createFolder({ id, encryptedName }));
    return this.applyFolder(session, record);
  }

  async renameFolder(id: string, name: string): Promise<VaultFolder> {
    const session = this.requireSession();
    const current = session.folders.get(id);
    if (!current) throw new Error(`unknown folder ${id}`);
    return this.putFolder(session, id, current.revision, name);
  }

  /** The server moves the folder's items out; a sync brings those changes in. */
  async deleteFolder(id: string): Promise<void> {
    this.requireSession();
    await this.call(() => this.api.deleteFolder(id));
    await this.sync();
  }

  async importItems(
    entries: { payload: ItemPayload; folderId: string | null }[],
  ): Promise<VaultItem[]> {
    const session = this.requireSession();
    if (entries.length === 0) return [];
    if (entries.length > MAX_BATCH_ITEMS) {
      throw new RangeError(`at most ${MAX_BATCH_ITEMS} items can be imported at once`);
    }
    const sealed = entries.map(({ payload, folderId }) => ({
      ...sealItem(session.keys.userKey, session.userId, uuidv7(this.clock.now()), payload),
      folderId,
    }));
    const { items } = await this.call(() => this.api.batchCreateItems(sealed));
    const decrypted = items.map((r) => decryptItem(session.keys, session.userId, r));
    if (this.session === session) {
      for (const item of decrypted) session.items.set(item.id, item);
      this.publish();
    }
    return decrypted;
  }

  async resolveConflict(
    error: ConflictError,
    choice: "mine" | "theirs",
  ): Promise<VaultItem | VaultFolder> {
    const session = this.requireSession();
    const c = error.conflict;
    if (c.kind === "item") {
      if (choice === "theirs") return this.applyItem(session, c.theirsRecord);
      return this.putItem(session, c.id, c.theirsRecord.revision, c.mine.payload, c.mine.folderId);
    }
    if (choice === "theirs") return this.applyFolder(session, c.theirsRecord);
    return this.putFolder(session, c.id, c.theirsRecord.revision, c.mine.name);
  }

  async updateSettings(settings: UserSettings): Promise<void> {
    const session = this.requireSession();
    await this.call(() => this.api.updateSettings(settings));
    if (this.session === session) {
      session.settings = settings;
      this.armLockTimer();
      this.publish();
    }
  }

  reauth(password: string): Promise<ReauthResponse> {
    const session = this.requireSession();
    return this.call(() => this.auth.reauth(session.email, password));
  }

  reauthTwoFactor(challengeToken: string, submission: TwoFactorSubmission) {
    this.requireSession();
    return this.call(() => this.auth.reauthTwoFactor(challengeToken, submission));
  }

  /** The new wrapped key is remembered so the next sync does not mistake it for an outside change. */
  async changePassword(newPassword: string): Promise<void> {
    const session = this.requireSession();
    const protectedUserKey = await this.call(() =>
      this.auth.changePassword(newPassword, session.keys.userKey),
    );
    if (this.session === session) session.protectedUserKey = protectedUserKey;
  }

  async deleteAccount(): Promise<void> {
    this.requireSession();
    await this.call(() => this.api.deleteAccount());
    this.tokens.set(null);
    this.handleSignedOut();
  }
```

3. Добавить приватные помощники рядом с `applyItem`:
```ts
  private async putItem(
    session: Session,
    id: string,
    revision: number,
    payload: ItemPayload,
    folderId: string | null,
  ): Promise<VaultItem> {
    const sealed = sealItem(session.keys.userKey, session.userId, id, payload);
    try {
      const record = await this.call(() =>
        this.api.updateItem(id, revision, {
          type: sealed.type,
          folderId,
          encryptedItemKey: sealed.encryptedItemKey,
          encryptedData: sealed.encryptedData,
        }),
      );
      return this.applyItem(session, record);
    } catch (error) {
      const current = conflictRecord<ItemRecord>(error);
      if (!current) throw error;
      throw new ConflictError({
        kind: "item",
        id,
        mine: { payload, folderId },
        theirs: decryptItem(session.keys, session.userId, current),
        theirsRecord: current,
      });
    }
  }

  private async putFolder(
    session: Session,
    id: string,
    revision: number,
    name: string,
  ): Promise<VaultFolder> {
    const encryptedName = sealFolderName(session.keys.userKey, session.userId, id, name);
    try {
      const record = await this.call(() => this.api.updateFolder(id, revision, encryptedName));
      return this.applyFolder(session, record);
    } catch (error) {
      const current = conflictRecord<FolderRecord>(error);
      if (!current) throw error;
      throw new ConflictError({
        kind: "folder",
        id,
        mine: { name },
        theirs: decryptFolder(session.keys, session.userId, current),
        theirsRecord: current,
      });
    }
  }

  private applyFolder(session: Session, record: FolderRecord): VaultFolder {
    const folder = decryptFolder(session.keys, session.userId, record);
    if (this.session === session) {
      session.folders.set(folder.id, folder);
      this.publish();
    }
    return folder;
  }

  private handleSignedOut(): void {
    this.discardPending();
    this.closeSession();
    this.setSnapshot({ state: "signed-out" });
  }
```

4. В `handleAuthFailure` заменить тело ветки на вызов `this.handleSignedOut();`.

5. После класса (на уровне модуля) добавить:
```ts
function conflictRecord<T>(error: unknown): T | null {
  if (!(error instanceof ApiError) || error.code !== "conflict") return null;
  const current = error.extra.current;
  return typeof current === "object" && current !== null ? (current as T) : null;
}
```

Если `discardPending`, `closeSession` и `setSnapshot` объявлены как `private` и `handleSignedOut` их видит (тот же класс), менять модификаторы не нужно.

- [ ] **Step 4: Запустить тесты**

Run: `pnpm --filter @pm/client test`
Expected: PASS: 12 новых тестов `vault-store-changes` и все предыдущие (7 + 6 + 13).

- [ ] **Step 5: Полная проверка и commit**

Run: `pnpm format && pnpm lint && pnpm typecheck && pnpm test`
Expected: всё зелёное во всех пакетах.

```bash
git add -A
git commit -m "feat(client): VaultStore edits, password history, conflicts, trash, folders, import and account operations"
```
