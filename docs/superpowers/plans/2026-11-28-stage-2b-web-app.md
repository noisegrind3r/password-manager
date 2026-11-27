# Этап 2b «Веб-приложение»: план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Веб-хранилище на React поверх готового `@pm/client`. В него входят:
- вход, 2FA, регистрация и разблокировка;
- список записей, карточка и редактор;
- папки, корзина, аудит;
- настройки и 2FA, админка.

Плюс UI-кит, E2E-тесты Playwright против настоящего сервера, браузерный режим тестов `@pm/crypto` и CI.

**Architecture:**
- Новый пакет `@pm/ui` (`packages/shared/ui`) с компонентами на Tailwind CSS 4. Модальные окна строятся на нативном `<dialog>`. Немодальные части берутся из Radix.
- Новое приложение `apps/web`: Vite 8, React 19, React Router 8.
- Вся логика хранилища остаётся в `VaultStore`. React читает его снимки через `useSyncExternalStore`.
- Все строки интерфейса лежат в одном словаре `ru.ts`.
- E2E поднимает PostgreSQL и API в отдельном процессе (`e2e/backend.ts` через tsx), а веб отдаёт через `vite preview` со строгой CSP.

**Tech Stack:** react 19.3.1, react-dom 19.3.1, react-router 8.5.3, vite 8.4.0, @vitejs/plugin-react 6.3.0, tailwindcss 4.3.5, @tailwindcss/vite 4.3.5, @radix-ui/react-dropdown-menu 2.2.1, @radix-ui/react-popover 1.3.1, @radix-ui/react-tooltip 1.4.1, @radix-ui/react-toast 1.3.1, @radix-ui/react-checkbox 1.4.1, @radix-ui/react-switch 1.4.1, lucide-react 1.82.0, clsx 2.1.1, tailwind-merge 3.7.1, @simplewebauthn/browser 14.0.0, qrcode 1.5.4, @types/qrcode 1.5.6, @types/react 19.3.3, @types/react-dom 19.3.0, @playwright/test 1.65.1, playwright 1.65.1, @vitest/browser 5.1.2, @vitest/browser-playwright 5.1.2, @testing-library/react 16.3.3, @testing-library/user-event 14.6.13, tsx 4.23.15.

**Spec:** `docs/superpowers/specs/2026-11-27-web-vault-design.md`, разделы 2, 6, 7.2 и 7.3. Основа: `docs/superpowers/specs/2026-11-27-password-manager-design.md`.

## Решения, проверенные на прототипе (внесены в спецификацию этим же коммитом)

- **Модальные окна только на нативном `<dialog>` (`showModal()`).** Radix Dialog, Select, AlertDialog и модальный DropdownMenu подключают `react-remove-scroll`, а тот вставляет `<style>`. Строгая CSP `style-src 'self'` его блокирует. Это проверено в Chromium: в консоли появляется нарушение CSP. Немодальные части Radix проходят без ошибок: DropdownMenu с `modal={false}`, Popover, Tooltip, Toast, Checkbox, Switch.
- **CSP выставляется на `vite preview` (то есть на собранную версию), а не на dev-сервер.** Vite в dev вставляет CSS через `<style>`. E2E работают против preview, а это та сборка, которая и поедет в production.
- **Оценка силы пароля показывается только числом score с русскими подписями.** Подсказки zxcvbn на английском, поэтому в русском интерфейсе они не нужны. `passwordStrength` по-прежнему возвращает score.
- **`VaultStore.updateItem` принимает необязательную ожидаемую ревизию** (`expectedRevision`). Редактор передаёт ревизию, с которой начал правку. Так фоновая синхронизация во время редактирования не превращается в молчаливую перезапись чужой правки: возникает конфликт.
- **Страница `/setup-2fa`.** Если администратор требует 2FA, а у пользователя её нет, `/sync` отвечает 403 и хранилище не открывается. Страница работает в состоянии `locked`, то есть с токеном, но без ключей. Она подключает TOTP напрямую через API и затем разблокирует хранилище.

## Global Constraints

- **Версии и окружение.** Версии зависимостей фиксированы точно, как в Tech Stack. Node ≥ 24, pnpm 12.23.0.
- **Строки интерфейса** берутся только через `t("key")` из `apps/web/src/i18n/ru.ts`. Строки, перечисленные в задачах плана, используются **дословно**: на них опираются E2E-тесты (`getByRole`, `getByLabel`). В `@pm/ui` русских строк нет, подписи передаются пропсами.
- **CSP.** Никаких inline `<script>` и `<style>`. Атрибут `style` нельзя задавать строкой, проп `style` в React допустим. Модальные окна делаются только через `Dialog` и `ConfirmDialog` из `@pm/ui`. Запрещены Radix Dialog, Select, AlertDialog и ContextMenu. DropdownMenu используется только через обёртку `Menu`, где `modal={false}`.
- **Внутри `Dialog` нельзя Popover, Menu, Tooltip и Toast.** Нативный модальный диалог находится в верхнем слое (top layer), поэтому порталы Radix под ним невидимы. Сообщения внутри диалогов показываются обычным текстом.
- **Ошибки.** Нельзя логировать или сериализовать объекты ошибок и данные хранилища: ни `console.*`, ни телеметрию, ни `JSON.stringify`. Особенно это касается `ConflictError`, в нём лежит открытый текст. Пользователю показывается только `errorMessage(error)`.
- **Хранилища браузера.** В `localStorage` можно хранить только `pm.session`, `pm.theme`, `pm.lastEmail` и `pm.rememberEmail`. `sessionStorage` и IndexedDB не используются.
- **Данные хранилища** доступны только через `VaultStore` (`useVault()` / `useVaultStore()`). `store.api.*` разрешено только для того, что `VaultStore` не оборачивает: аккаунт, сессии, журнал, 2FA, админка.
- **Доступность.** У каждого поля ввода есть видимая подпись (`<label>`). У кнопок-иконок есть `aria-label`. У диалогов есть заголовок. Списки размечены как `role="list"`.
- **Внешняя сеть** — только HIBP через `hibpCount`. В E2E HIBP подменяется заглушкой.
- **Консоль в E2E.** Каждый E2E-тест проходит с пустой консолью ошибок. Исключение: строки `Failed to load resource`, то есть штатные ответы 4xx.
- **Перед коммитом:** `pnpm format && pnpm lint && pnpm typecheck`. Сообщение коммита заканчивается строкой `Co-Authored-By` из вашей среды.
- **Docker** нужен для тестов `@pm/client` и `@pm/server` и для E2E.

## Review Focus

1. **Перезагрузка на шаге 2FA.** Страница `/login/2fa` без начатого входа ведёт на `/login` и не падает. Тест: Task 4 (`a reload on the two-factor step goes back to login`).
2. **Выход в одной вкладке.** Другая вкладка переходит на `/login` по событию `storage`, без перезагрузки. Тест: Task 4 (`signing out in one tab sends the other tab to login`).
3. **Кнопка «Назад» после блокировки** не показывает расшифрованную запись. Тест: Task 5 (`after locking, going back does not reveal the record`).
4. **Повторное копирование в течение 30 с.** Таймер очистки первого копирования не стирает второе. Тест: Task 3 (`clipboard: a newer copy is not cleared by an older timer`).
5. **Кириллица в поиске.** Поиск не зависит от регистра: «почта» находит «Почта». Тест: Task 5 (`creates a login with the generator, finds it…`).

---

## Карта файлов

```
packages/shared/client/src/vault-store.ts        (Task 1) updateItem(expectedRevision), порядок проверок токена, signIn закрывает старую сессию
apps/server/src/{app.ts,context.ts,auth/routes.ts,testing.ts}   (Task 1) настраиваемый лимит auth-маршрутов для тестов, порт тестового сервера
packages/shared/ui/                               (Task 2) @pm/ui: theme.css, cn, Button, IconButton, Field, TextField, PasswordField,
                                                   TextareaField, SelectField, Checkbox, Switch, Dialog, ConfirmDialog, Menu*, Popover*,
                                                   Tooltip, ToastProvider/useToast, Spinner, Banner; браузерные тесты
packages/shared/crypto/vitest.browser.config.ts   (Task 2) векторы @pm/crypto в Chromium
apps/web/
  package.json, tsconfig.json, tsconfig.node.json, vite.config.ts, index.html, playwright.config.ts, vitest.config.ts
  src/main.tsx, src/index.css
  src/i18n/{ru.ts,t.ts}
  src/lib/{errors.ts,clipboard.ts,return-to.ts,theme.ts}
  src/vault/{VaultProvider.tsx,sign-in-flow.tsx,use-account.ts}
  src/app/{App.tsx,router.tsx,access.ts,guards.tsx,RootLayout.tsx,AppShell.tsx,Sidebar.tsx,Placeholder.tsx}
  src/features/auth/{LoginPage,TwoFactorPage,TwoFactorForm,RegisterPage,EmergencySheet,UnlockPage,StrengthMeter}.tsx
  src/features/vault/{VaultPage,ItemList,ItemView,ItemEditor,GeneratorPopover,TotpCode,ConflictDialog,FolderDialogs,item-filter}.tsx|ts
  src/features/audit/AuditPage.tsx
  src/features/settings/{SettingsLayout,AccountSettings,SecuritySettings,DevicesSettings,EventsSettings,SetupTwoFactorPage}.tsx
  src/features/settings/{ReauthDialog.tsx,reauth.tsx}
  src/features/admin/{AdminLayout,AdminUsers,AdminInvites,AdminSettings}.tsx
  test/*.test.ts                                   модульные тесты чистых функций (Node)
  e2e/{backend.ts,helpers.ts,*.spec.ts}            Playwright
.github/workflows/ci.yml, README.md                (Task 10)
```

---

### Task 1: доработки `@pm/client` и тестового сервера

**Files:**
- Modify: `packages/shared/client/src/vault-store.ts`
- Modify: `apps/server/src/app.ts`, `apps/server/src/context.ts`, `apps/server/src/auth/routes.ts`, `apps/server/src/testing.ts`
- Test: `packages/shared/client/test/vault-store-ui.test.ts` (новый), `apps/server/test/app.test.ts` (дописать один тест)

**Interfaces:**
- Produces:
  - `VaultStore.updateItem(id, payload, folderId, expectedRevision?: number)`;
  - `AppDeps.authRateLimit?: { max: number; timeWindow: string }`;
  - `Ctx.authRateLimit`;
  - `startTestServer({ databaseUrl, now?, webauthnOrigin?, port?, authRateLimitMax? })`.

Изменения:
1. **`updateItem(id, payload, folderId, expectedRevision?)`.** Если `expectedRevision` передан, PUT уходит с ним, а не с текущей ревизией из кэша. Сервер ответит 409, и вызывающий получит `ConflictError`. История паролей по-прежнему считается от текущей кэшированной версии.
2. **Порядок проверок в `#handleFailure`.** Первой вызывается `#replacedFromOutside(session)`, и если она сработала, выходим. Только потом проверяется `session_expired` собственного токена. Так выход и новый вход в другой вкладке во время запроса дают `locked`, а не `signed-out`.
3. **`signIn` закрывает текущую открытую сессию** (`#closeSession()`) до того, как сохранить новый токен. Иначе вызовы старой сессии увидят новый токен и заблокируют только что начатый вход.
4. **Сервер: лимит auth-маршрутов задаётся снаружи.** Константа `limited` в `auth/routes.ts` строится внутри `publicAuthRoutes` и `privateAuthRoutes` из `ctx.authRateLimit`. `buildApp` по умолчанию берёт `AUTH_RATE_LIMIT`. `startTestServer` принимает `authRateLimitMax` (окно 1 минута) и `port` (по умолчанию 0).

- [ ] **Step 1: Написать падающие тесты**

`packages/shared/client/test/vault-store-ui.test.ts`:
```ts
import { describe, expect, test } from "vitest";
import { ConflictError } from "../src/index";
import { DEVICE, loginPayload, makeClient, signedInClient, useServer } from "./helpers";

const env = useServer();
type Store = import("../src/index").VaultStore;
const unlocked = (store: Store) => {
  const snap = store.getSnapshot();
  if (snap.state !== "unlocked") throw new Error(`expected unlocked, got ${snap.state}`);
  return snap;
};

describe("updateItem with an expected revision", () => {
  test("raises a conflict when the record changed after editing started, even after a sync", async () => {
    const a = await signedInClient(env);
    const b = await signedInClient(env, { email: a.email, register: false });
    const item = await a.store.createItem(loginPayload("Shared"));
    const editingFrom = item.revision;
    await b.store.sync();
    await b.store.updateItem(item.id, loginPayload("Edited by B"), null);
    await a.store.sync(); // the editor's background sync already pulled B's version
    const error = await a.store
      .updateItem(item.id, loginPayload("Edited by A"), null, editingFrom)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
  });

  test("without an expected revision the cached one is used, as before", async () => {
    const a = await signedInClient(env);
    const item = await a.store.createItem(loginPayload("Mine"));
    const updated = await a.store.updateItem(item.id, loginPayload("Mine 2"), null);
    expect(updated.revision).toBeGreaterThan(item.revision);
  });
});

describe("token identity", () => {
  test("another tab signing out and in during a request locks instead of signing out", async () => {
    const a = await signedInClient(env);
    const other = makeClient(env, { tokens: a.tokens });
    await other.store.unlock(a.password);
    await other.store.signOut();
    const again = await other.store.signIn(a.email, a.password, DEVICE);
    expect(again.status).toBe("ok");
    await a.store.sync().catch(() => {});
    expect(a.store.getSnapshot()).toEqual({ state: "locked", reason: "manual" });
  });

  test("signing in while unlocked replaces the session cleanly", async () => {
    const a = await signedInClient(env);
    await a.store.createItem(loginPayload("Kept"));
    const result = await a.store.signIn(a.email, a.password, DEVICE);
    expect(result.status).toBe("ok");
    expect(unlocked(a.store).items).toHaveLength(1);
  });
});
```

В `apps/server/test/app.test.ts` дописать (импорт `buildApp`, `testConfig`, `inject` уже есть в helpers и файле; если `buildApp` не импортирован, добавьте импорт из `../src/app`):
```ts
  test("the auth rate limit can be configured", async () => {
    const app = await buildApp({
      db: t.db,
      config: testConfig(inject("databaseUrl")),
      logger: false,
      authRateLimit: { max: 2, timeWindow: "1 minute" },
    });
    const prelogin = () =>
      app.inject({ method: "POST", url: "/api/v1/auth/prelogin", payload: { email: "a@b.cd" } });
    expect((await prelogin()).statusCode).toBe(200);
    expect((await prelogin()).statusCode).toBe(200);
    expect((await prelogin()).statusCode).toBe(429);
    await app.close();
  });
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/client exec vitest run vault-store-ui` и `pnpm --filter @pm/server exec vitest run app.test`
Expected: оба запуска FAIL. В клиенте нет конфликта, состояние `signed-out` вместо `locked`. На сервере 200 вместо 429, а `authRateLimit` неизвестен типам.

- [ ] **Step 3: Реализовать**

`vault-store.ts`:
- `updateItem(id: string, payload: ItemPayload, folderId: string | null, expectedRevision?: number)`: в `#putItem` передаётся `expectedRevision ?? current.revision`.
- `#handleFailure(session, error)`:
  ```ts
  #handleFailure(session: Session, error: unknown): void {
    if (this.#session !== session) return;
    if (this.#replacedFromOutside(session)) return;
    if (isApiError(error, "session_expired") && requestTokens.get(error) === session.token) {
      this.#handleSignedOut();
    }
  }
  ```
- `signIn`: сразу после проверки поколения, до `this.#tokens.set(...)` в ветке `ok`, вызвать `this.#closeSession()`. Тот же вызов нужен в `completeTwoFactor` перед `this.#tokens.set(token)`.

`apps/server/src/context.ts`: добавить поле `authRateLimit: { max: number; timeWindow: string }`.

`apps/server/src/app.ts`:
- в `AppDeps` добавить `authRateLimit?: { max: number; timeWindow: string }`;
- в `ctx` добавить `authRateLimit: deps.authRateLimit ?? AUTH_RATE_LIMIT`, импорт из `./http/rate-limit`.

`apps/server/src/auth/routes.ts`: удалить модульную константу `limited`. В начале `publicAuthRoutes` и `privateAuthRoutes` объявить `const limited = { config: { rateLimit: ctx.authRateLimit } };`.

`apps/server/src/testing.ts`:
- в опции добавить `port?: number; authRateLimitMax?: number`;
- в `buildApp` передать `authRateLimit: options.authRateLimitMax === undefined ? undefined : { max: options.authRateLimitMax, timeWindow: "1 minute" }`;
- вызывать `app.listen({ port: options.port ?? 0, host: "127.0.0.1" })`.

- [ ] **Step 4: Запустить тесты**

Run: `pnpm --filter @pm/client test && pnpm --filter @pm/server test`
Expected: PASS: в клиенте 77 старых и 4 новых теста, на сервере 114 старых и 1 новый.

- [ ] **Step 5: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/client apps/server
git commit -m "feat(client,server): editor conflict detection, token check order, configurable auth rate limit for tests"
```

---
### Task 2: пакет `@pm/ui` и браузерные тесты `@pm/crypto`

**Files:**
- Create: `packages/shared/ui/package.json`, `tsconfig.json`, `vitest.config.ts`
- Create: `packages/shared/ui/src/{theme.css,cn.ts,button.tsx,field.tsx,inputs.tsx,checkbox.tsx,dialog.tsx,menu.tsx,popover.tsx,toast.tsx,feedback.tsx,index.ts}`
- Test: `packages/shared/ui/test/components.test.tsx`
- Create: `packages/shared/crypto/vitest.browser.config.ts`; Modify: `packages/shared/crypto/package.json`
- Modify: `pnpm-workspace.yaml` (если pnpm потребует `allowBuilds` для новых пакетов)

**Interfaces:**
- Produces (`@pm/ui`, экспорт из `src/index.ts`):
  - `cn(...classes)`;
  - `Button({ variant?: "primary"|"secondary"|"ghost"|"danger"; size?: "sm"|"md"; loading? })`, `IconButton({ label })`;
  - `Field({ label, error?, description?, children: ({ id, describedBy, invalid }) => ReactNode })`;
  - `TextField`, `PasswordField({ showLabel, hideLabel })`, `TextareaField`, `SelectField({ options: { value; label }[] })`;
  - `Checkbox({ label, checked, onCheckedChange })`, `Switch({ label, checked, onCheckedChange })`;
  - `Dialog({ open, onOpenChange, title, description?, children })`;
  - `ConfirmDialog({ open, onOpenChange, title, description?, confirmLabel, cancelLabel, danger?, onConfirm })`;
  - `Menu`, `MenuTrigger`, `MenuContent`, `MenuItem`;
  - `Popover`, `PopoverTrigger`, `PopoverContent`;
  - `Tooltip({ content, children })`;
  - `ToastProvider`, `useToast(): (message, tone?) => void`;
  - `Spinner`, `Banner({ tone?: "info"|"warning"|"error"; action? })`.
- CSS: `@pm/ui/theme.css`. Это токены цветов (`bg-surface`, `bg-surface-2`, `text-fg`, `text-muted`, `border-border`, `bg-accent`, `text-accent-fg`, `text-danger`, `bg-danger`, `text-warning`, `text-success`) и вариант `dark:`. Тёмная тема включается классом `.dark` на `<html>`.

- [ ] **Step 1: Пакет и зависимости**

`packages/shared/ui/package.json`:
```json
{
  "name": "@pm/ui",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts", "./theme.css": "./src/theme.css" },
  "scripts": { "test": "vitest run", "typecheck": "tsc -p ." },
  "peerDependencies": { "react": "^19", "react-dom": "^19" },
  "dependencies": {
    "@radix-ui/react-checkbox": "1.4.1",
    "@radix-ui/react-dropdown-menu": "2.2.1",
    "@radix-ui/react-popover": "1.3.1",
    "@radix-ui/react-switch": "1.4.1",
    "@radix-ui/react-toast": "1.3.1",
    "@radix-ui/react-tooltip": "1.4.1",
    "clsx": "2.1.1",
    "lucide-react": "1.82.0",
    "tailwind-merge": "3.7.1"
  },
  "devDependencies": {
    "@testing-library/react": "16.3.3",
    "@testing-library/user-event": "14.6.13",
    "@types/react": "19.3.3",
    "@types/react-dom": "19.3.0",
    "@vitest/browser": "5.1.2",
    "@vitest/browser-playwright": "5.1.2",
    "playwright": "1.65.1",
    "react": "19.3.1",
    "react-dom": "19.3.1"
  }
}
```

`packages/shared/ui/tsconfig.json`:
```json
{
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2023", "DOM", "DOM.Iterable"], "jsx": "react-jsx", "types": [] },
  "include": ["src", "test", "vitest.config.ts"]
}
```

`packages/shared/ui/vitest.config.ts`:
```ts
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.tsx"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
```

Run: `pnpm install && pnpm exec playwright install chromium`

Если `tsc` не находит типы `vitest/config` или `@vitest/browser-playwright` в `vitest.config.ts`, уберите `vitest.config.ts` из `include` в tsconfig. Конфиг проверяет сам Vitest.

- [ ] **Step 2: Написать падающие тесты**

`packages/shared/ui/test/components.test.tsx`:
```tsx
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  PasswordField,
  TextField,
  ToastProvider,
  useToast,
} from "../src/index";

function DialogHarness({ onClosed }: { onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Открыть</Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onClosed();
        }}
        title="Заголовок"
        description="Описание"
      >
        <Button onClick={() => setOpen(false)}>Закрыть</Button>
      </Dialog>
    </>
  );
}

describe("Dialog", () => {
  test("opens as a modal with a name, closes on Escape and returns focus", async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(<DialogHarness onClosed={onClosed} />);
    const trigger = screen.getByRole("button", { name: "Открыть" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Заголовок" });
    expect(dialog).toHaveProperty("open", true);
    expect(screen.getByText("Описание")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClosed).toHaveBeenCalled());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  test("ConfirmDialog stays open when onConfirm throws", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="Удалить?"
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        danger
        onConfirm={async () => {
          throw new Error("nope");
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Удалить" })).toBeTruthy());
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

describe("fields", () => {
  test("TextField links its label, description and error", () => {
    render(<TextField label="Email" description="Подсказка" error="Ошибка" defaultValue="" />);
    const input = screen.getByLabelText("Email");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy.split(" ")).toHaveLength(2);
    expect(screen.getByRole("alert").textContent).toBe("Ошибка");
  });

  test("PasswordField toggles visibility with labelled buttons", async () => {
    const user = userEvent.setup();
    render(<PasswordField label="Пароль" showLabel="Показать" hideLabel="Скрыть" defaultValue="x" />);
    const input = screen.getByLabelText("Пароль", { selector: "input" });
    expect(input.getAttribute("type")).toBe("password");
    await user.click(screen.getByRole("button", { name: "Показать" }));
    expect(input.getAttribute("type")).toBe("text");
    await user.click(screen.getByRole("button", { name: "Скрыть" }));
    expect(input.getAttribute("type")).toBe("password");
  });

  test("Checkbox toggles from its label", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Checkbox label="Согласен" checked={false} onCheckedChange={onChange} />);
    await user.click(screen.getByText("Согласен"));
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("Menu and toasts", () => {
  test("a menu item fires onSelect", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <Menu>
        <MenuTrigger asChild>
          <Button>Меню</Button>
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={onSelect}>Пункт</MenuItem>
        </MenuContent>
      </Menu>,
    );
    await user.click(screen.getByRole("button", { name: "Меню" }));
    await user.click(await screen.findByRole("menuitem", { name: "Пункт" }));
    expect(onSelect).toHaveBeenCalled();
  });

  test("useToast shows a message", async () => {
    const user = userEvent.setup();
    function Pusher() {
      const toast = useToast();
      return <Button onClick={() => toast("Готово", "success")}>Тост</Button>;
    }
    render(
      <ToastProvider>
        <Pusher />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Тост" }));
    expect((await screen.findAllByText("Готово")).length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 3: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/ui test`
Expected: FAIL: `Failed to resolve import "../src/index"`.

- [ ] **Step 4: Реализовать**

`packages/shared/ui/src/theme.css`:
```css
@custom-variant dark (&:where(.dark, .dark *));

@theme inline {
  --color-surface: var(--pm-surface);
  --color-surface-2: var(--pm-surface-2);
  --color-fg: var(--pm-fg);
  --color-muted: var(--pm-muted);
  --color-border: var(--pm-border);
  --color-accent: var(--pm-accent);
  --color-accent-fg: var(--pm-accent-fg);
  --color-danger: var(--pm-danger);
  --color-warning: var(--pm-warning);
  --color-success: var(--pm-success);
}

:root {
  color-scheme: light;
  --pm-surface: #ffffff;
  --pm-surface-2: #f4f5f7;
  --pm-fg: #14171f;
  --pm-muted: #5d6472;
  --pm-border: #d8dbe2;
  --pm-accent: #2f5fdc;
  --pm-accent-fg: #ffffff;
  --pm-danger: #c62f2f;
  --pm-warning: #a15c00;
  --pm-success: #1d7a3a;
}

.dark {
  color-scheme: dark;
  --pm-surface: #12151b;
  --pm-surface-2: #1b1f27;
  --pm-fg: #e8eaf0;
  --pm-muted: #9aa1ae;
  --pm-border: #2c313c;
  --pm-accent: #6f93ff;
  --pm-accent-fg: #0b0d12;
  --pm-danger: #ff6b6b;
  --pm-warning: #f2b45a;
  --pm-success: #57c27a;
}
```

`packages/shared/ui/src/cn.ts`:
```ts
import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));
```

`packages/shared/ui/src/feedback.tsx`:
```tsx
import type { ReactNode } from "react";
import { cn } from "./cn";

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-5 animate-spin rounded-full border-2 border-current border-t-transparent",
        className,
      )}
    />
  );
}

const TONES = {
  info: "border-border bg-surface-2 text-fg",
  warning: "border-warning/40 bg-warning/10 text-fg",
  error: "border-danger/40 bg-danger/10 text-fg",
} as const;

export function Banner({
  tone = "info",
  children,
  action,
  className,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm",
        TONES[tone],
        className,
      )}
    >
      <div>{children}</div>
      {action}
    </div>
  );
}
```

`packages/shared/ui/src/button.tsx`:
```tsx
import type { ComponentProps } from "react";
import { cn } from "./cn";
import { Spinner } from "./feedback";

const VARIANTS = {
  primary: "bg-accent text-accent-fg hover:opacity-90",
  secondary: "border border-border bg-surface-2 text-fg hover:bg-surface",
  ghost: "text-fg hover:bg-surface-2",
  danger: "bg-danger text-white hover:opacity-90",
} as const;

export type ButtonProps = ComponentProps<"button"> & {
  variant?: keyof typeof VARIANTS;
  size?: "sm" | "md";
  loading?: boolean;
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  className,
  disabled,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      // biome-ignore lint/a11y/useButtonType: the default is "button", callers may pass "submit"
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        "disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-8 px-3 text-sm" : "h-10 px-4",
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner className="size-4" /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  ...rest
}: Omit<ButtonProps, "aria-label"> & { label: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={label}
      title={label}
      className={cn("px-2", className)}
      {...rest}
    />
  );
}
```
Если Biome не принимает `biome-ignore` для этого правила (правило может не срабатывать на выражение), удалите комментарий.

`packages/shared/ui/src/field.tsx`:
```tsx
import { type ReactNode, useId } from "react";
import { cn } from "./cn";

export type FieldControlProps = { id: string; describedBy: string | undefined; invalid: boolean };

export function Field({
  label,
  error,
  description,
  className,
  children,
}: {
  label: string;
  error?: string | null;
  description?: string;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const describedBy =
    [description ? descriptionId : null, error ? errorId : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="font-medium text-fg text-sm">
        {label}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {description ? (
        <p id={descriptionId} className="text-muted text-xs">
          {description}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
```

`packages/shared/ui/src/inputs.tsx`:
```tsx
import { Eye, EyeOff } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { IconButton } from "./button";
import { cn } from "./cn";
import { Field } from "./field";

export const CONTROL_CLASS =
  "w-full rounded-md border border-border bg-surface px-3 text-fg placeholder:text-muted " +
  "focus-visible:outline-2 focus-visible:outline-accent aria-invalid:border-danger disabled:opacity-60";

type Labelled = { label: string; error?: string | null; description?: string };

export type TextFieldProps = Omit<ComponentProps<"input">, "id"> & Labelled;

export function TextField({ label, error, description, className, ...input }: TextFieldProps) {
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <input
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={cn(CONTROL_CLASS, "h-10")}
          {...input}
        />
      )}
    </Field>
  );
}

export type PasswordFieldProps = Omit<TextFieldProps, "type"> & {
  showLabel: string;
  hideLabel: string;
};

export function PasswordField({
  label,
  error,
  description,
  className,
  showLabel,
  hideLabel,
  ...input
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={id}
            type={visible ? "text" : "password"}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            autoComplete="off"
            spellCheck={false}
            className={cn(CONTROL_CLASS, "h-10 pr-11 font-mono")}
            {...input}
          />
          <IconButton
            label={visible ? hideLabel : showLabel}
            onClick={() => setVisible((v) => !v)}
            className="absolute top-1 right-1"
          >
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </IconButton>
        </div>
      )}
    </Field>
  );
}

export type TextareaFieldProps = Omit<ComponentProps<"textarea">, "id"> & Labelled;

export function TextareaField({ label, error, description, className, ...rest }: TextareaFieldProps) {
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <textarea
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={cn(CONTROL_CLASS, "min-h-24 py-2")}
          {...rest}
        />
      )}
    </Field>
  );
}

export type SelectFieldProps = Omit<ComponentProps<"select">, "id" | "children"> &
  Labelled & { options: { value: string; label: string }[] };

export function SelectField({
  label,
  error,
  description,
  className,
  options,
  ...rest
}: SelectFieldProps) {
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <select
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={cn(CONTROL_CLASS, "h-10")}
          {...rest}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
```

`packages/shared/ui/src/checkbox.tsx`:
```tsx
import * as RadixCheckbox from "@radix-ui/react-checkbox";
import * as RadixSwitch from "@radix-ui/react-switch";
import { Check } from "lucide-react";
import { useId } from "react";

type ToggleProps = {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
};

export function Checkbox({ label, checked, onCheckedChange, disabled }: ToggleProps) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <RadixCheckbox.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onCheckedChange(value === true)}
        className="flex size-4 shrink-0 items-center justify-center rounded border border-border bg-surface focus-visible:outline-2 focus-visible:outline-accent data-[state=checked]:border-accent data-[state=checked]:bg-accent"
      >
        <RadixCheckbox.Indicator>
          <Check className="size-3 text-accent-fg" />
        </RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      <label htmlFor={id} className="text-fg text-sm">
        {label}
      </label>
    </div>
  );
}

export function Switch({ label, checked, onCheckedChange, disabled }: ToggleProps) {
  const id = useId();
  return (
    <div className="flex items-center gap-3">
      <RadixSwitch.Root
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="relative h-6 w-11 shrink-0 rounded-full bg-border transition-colors focus-visible:outline-2 focus-visible:outline-accent data-[state=checked]:bg-accent"
      >
        <RadixSwitch.Thumb className="block size-5 translate-x-0.5 rounded-full bg-surface shadow transition-transform data-[state=checked]:translate-x-[22px]" />
      </RadixSwitch.Root>
      <label htmlFor={id} className="text-fg text-sm">
        {label}
      </label>
    </div>
  );
}
```

`packages/shared/ui/src/dialog.tsx`:
```tsx
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "./button";
import { cn } from "./cn";

export type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  className?: string;
};

/**
 * Native modal <dialog>: focus trap, Escape, inert background and focus return come from the
 * browser, and nothing injects <style> (strict CSP). Radix portals do not render above it, so no
 * Popover/Menu/Tooltip/Toast inside. Content mounts only while open, so forms reset on reopen.
 */
export function Dialog({ open, onOpenChange, title, description, children, className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={() => onOpenChange(false)}
      className={cn(
        "m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-6 text-fg shadow-xl backdrop:bg-black/50",
        className,
      )}
    >
      {open ? (
        <>
          <h2 id={titleId} className="font-semibold text-lg">
            {title}
          </h2>
          {description ? (
            <p id={descriptionId} className="mt-1 text-muted text-sm">
              {description}
            </p>
          ) : null}
          <div className="mt-4">{children}</div>
        </>
      ) : null}
    </dialog>
  );
}

export type ConfirmDialogProps = Omit<DialogProps, "children"> & {
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  /** Reports its own errors; a thrown error keeps the dialog open. */
  onConfirm: () => Promise<void> | void;
};

export function ConfirmDialog({
  confirmLabel,
  cancelLabel,
  danger,
  onConfirm,
  ...dialog
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog {...dialog}>
      <div className="flex justify-end gap-2">
        <Button onClick={() => dialog.onOpenChange(false)} disabled={busy}>
          {cancelLabel}
        </Button>
        <Button
          variant={danger ? "danger" : "primary"}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              dialog.onOpenChange(false);
            } catch {
              // stays open; the caller has shown the error
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}
```

`packages/shared/ui/src/menu.tsx`:
```tsx
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import type { ComponentProps } from "react";
import { cn } from "./cn";

/** Always non-modal: the modal variant injects <style> for scroll locking, which the CSP blocks. */
export function Menu(props: Omit<ComponentProps<typeof DropdownMenu.Root>, "modal">) {
  return <DropdownMenu.Root modal={false} {...props} />;
}

export const MenuTrigger = DropdownMenu.Trigger;

export function MenuContent({ className, ...rest }: ComponentProps<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        sideOffset={4}
        className={cn(
          "z-50 min-w-44 rounded-md border border-border bg-surface p-1 text-fg shadow-lg",
          className,
        )}
        {...rest}
      />
    </DropdownMenu.Portal>
  );
}

export function MenuItem({ className, ...rest }: ComponentProps<typeof DropdownMenu.Item>) {
  return (
    <DropdownMenu.Item
      className={cn(
        "flex cursor-default select-none items-center gap-2 rounded px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-2",
        className,
      )}
      {...rest}
    />
  );
}
```

`packages/shared/ui/src/popover.tsx`:
```tsx
import * as RadixPopover from "@radix-ui/react-popover";
import * as RadixTooltip from "@radix-ui/react-tooltip";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;

export function PopoverContent({ className, ...rest }: ComponentProps<typeof RadixPopover.Content>) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        sideOffset={6}
        className={cn(
          "z-50 w-80 rounded-md border border-border bg-surface p-4 text-fg shadow-lg",
          className,
        )}
        {...rest}
      />
    </RadixPopover.Portal>
  );
}

export function Tooltip({ content, children }: { content: string; children: ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={300}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            sideOffset={4}
            className="z-50 rounded bg-fg px-2 py-1 text-surface text-xs"
          >
            {content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
```

`packages/shared/ui/src/toast.tsx`:
```tsx
import * as RadixToast from "@radix-ui/react-toast";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { cn } from "./cn";

type Tone = "info" | "success" | "error";
type ToastItem = { id: number; message: string; tone: Tone };
type PushToast = (message: string, tone?: Tone) => void;

const ToastContext = createContext<PushToast | null>(null);
let nextId = 1;

const TONES: Record<Tone, string> = {
  info: "border-border",
  success: "border-success/50",
  error: "border-danger/50",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback<PushToast>((message, tone = "info") => {
    setItems((current) => [...current, { id: nextId++, message, tone }]);
  }, []);
  return (
    <ToastContext value={push}>
      <RadixToast.Provider duration={4000}>
        {children}
        {items.map((item) => (
          <RadixToast.Root
            key={item.id}
            onOpenChange={(open) => {
              if (!open) setItems((current) => current.filter((t) => t.id !== item.id));
            }}
            className={cn(
              "rounded-md border bg-surface px-4 py-3 text-fg text-sm shadow-lg",
              TONES[item.tone],
            )}
          >
            <RadixToast.Title>{item.message}</RadixToast.Title>
          </RadixToast.Root>
        ))}
        <RadixToast.Viewport className="fixed right-4 bottom-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none" />
      </RadixToast.Provider>
    </ToastContext>
  );
}

export function useToast(): PushToast {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast must be used inside <ToastProvider>");
  return push;
}
```

`packages/shared/ui/src/index.ts`:
```ts
export * from "./button";
export * from "./checkbox";
export * from "./cn";
export * from "./dialog";
export * from "./feedback";
export * from "./field";
export * from "./inputs";
export * from "./menu";
export * from "./popover";
export * from "./toast";
```

- [ ] **Step 5: Браузерный режим для `@pm/crypto`**

`packages/shared/crypto/vitest.browser.config.ts`:
```ts
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/kdf.test.ts", "test/aead.test.ts", "test/account.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
```

В `packages/shared/crypto/package.json`:
- в `devDependencies` добавить `"@vitest/browser": "5.1.2"`, `"@vitest/browser-playwright": "5.1.2"`, `"playwright": "1.65.1"`;
- скрипт `test` заменить на `"vitest run && vitest run --config vitest.browser.config.ts"`.

Те же эталонные векторы Argon2id и BLAKE2b теперь проверяются и в Chromium, как требует спецификация (раздел 7.1).

Если какой-то из трёх файлов использует Node-only API (`Buffer`, `node:*`), уберите его из `include` и укажите это в отчёте. Векторы из `kdf.test.ts` обязаны работать в браузере.

- [ ] **Step 6: Запустить тесты**

Run: `pnpm install && pnpm --filter @pm/ui test && pnpm --filter @pm/crypto test`
Expected:
- `@pm/ui`: PASS, 7 тестов в Chromium;
- `@pm/crypto`: Node-набор PASS, затем браузерный набор PASS;
- в выводе нет предупреждений React про `act()`. Если они есть, оберните ожидания в `waitFor`.

- [ ] **Step 7: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add packages/shared/ui packages/shared/crypto pnpm-lock.yaml pnpm-workspace.yaml
git commit -m "feat(ui): CSP-safe component kit on native dialog and non-modal Radix; crypto vectors in the browser"
```

---
### Task 3: каркас `apps/web` и инфраструктура E2E

**Files:**
- Create: `apps/web/{package.json,tsconfig.json,tsconfig.node.json,vite.config.ts,vitest.config.ts,playwright.config.ts,index.html}`
- Create: `apps/web/src/{main.tsx,index.css}`
- Create: `apps/web/src/i18n/{ru.ts,t.ts}`
- Create: `apps/web/src/lib/{errors.ts,clipboard.ts,return-to.ts,theme.ts}`
- Create: `apps/web/src/vault/{VaultProvider.tsx,sign-in-flow.tsx}`
- Create: `apps/web/src/app/{App.tsx,router.tsx,access.ts,guards.tsx,RootLayout.tsx,AppShell.tsx,Sidebar.tsx,Placeholder.tsx}`
- Create: `apps/web/test/{t.test.ts,errors.test.ts,clipboard.test.ts,return-to.test.ts,access.test.ts}`
- Create: `apps/web/e2e/{backend.ts,helpers.ts,smoke.spec.ts}`
- Modify: root `package.json` (script `test:e2e`), `.gitignore` (`test-results/`, `playwright-report/`)

**Interfaces:**
- Consumes:
  - from `@pm/client`: `createApiClient`, `localStorageTokenStore`, `AuthService`, `VaultStore`, `VaultSnapshot`, the error classes and `isApiError`;
  - from `@pm/crypto`: `initCrypto`;
  - from `@pm/ui`: all components;
  - from `@pm/server/testing`: `startTestDatabase`, `startTestServer` (Task 1, with `port` and `authRateLimitMax`).
- Produces (later tasks use these):
  - `t(key, params?)`, `MessageKey`, and the `ru` dictionary. Later tasks add keys to it.
  - `errorMessage(error): string`.
  - `createClipboard(clipboard, timers?, clearAfterMs?) → { copy(text): Promise<void> }` and the app instance `appClipboard`.
  - `safeReturnTo(value): string | null`.
  - `getTheme`, `setTheme`, `applyTheme`, `Theme`.
  - `VaultProvider`, `useVaultStore(): VaultStore`, `useVault(): VaultSnapshot`.
  - `SignInFlowProvider`, `useSignInFlow(): { flow: PendingSignIn | null; setFlow(flow | null) }`, with `PendingSignIn = { challengeToken; methods; webauthnOptions? }`.
  - `decideAccess(required, snapshot, pending): string | null` (the redirect, or null), and the guards `RequireSignedOut`, `RequirePendingSignIn`, `RequireLocked`, `RequireUnlocked`, `RequireAdmin`.
  - `AppShell`, `Sidebar`, `Placeholder({ title })`.
  - E2E: `test`/`expect` with a console guard and an HIBP stub, `guardContext(context)`, `invite(role)`, `uniqueEmail(prefix?)`, `PASSWORD`, `totpCode(secret, timeMs?)`, `freshTotp(secret, afterStep?)`, `addVirtualAuthenticator(page)`.

- [ ] **Step 1: Пакет**

`apps/web/package.json`:
```json
{
  "name": "@pm/web",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "preview": "vite preview",
    "test": "vitest run",
    "test:e2e": "playwright test",
    "typecheck": "tsc -p . && tsc -p tsconfig.node.json"
  },
  "dependencies": {
    "@pm/api": "workspace:*",
    "@pm/client": "workspace:*",
    "@pm/crypto": "workspace:*",
    "@pm/ui": "workspace:*",
    "@pm/vault": "workspace:*",
    "@simplewebauthn/browser": "14.0.0",
    "lucide-react": "1.82.0",
    "qrcode": "1.5.4",
    "react": "19.3.1",
    "react-dom": "19.3.1",
    "react-router": "8.5.3"
  },
  "devDependencies": {
    "@playwright/test": "1.65.1",
    "@pm/server": "workspace:*",
    "@tailwindcss/vite": "4.3.5",
    "@types/qrcode": "1.5.6",
    "@types/react": "19.3.3",
    "@types/react-dom": "19.3.0",
    "@vitejs/plugin-react": "6.3.0",
    "tailwindcss": "4.3.5",
    "tsx": "4.23.15",
    "vite": "8.4.0"
  }
}
```

`apps/web/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "types": ["vite/client"]
  },
  "include": ["src", "test"]
}
```

`apps/web/tsconfig.node.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "lib": ["ES2023", "DOM"], "types": ["node"] },
  "include": ["vite.config.ts", "vitest.config.ts", "playwright.config.ts", "e2e"]
}
```

`apps/web/vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { include: ["test/**/*.test.ts"], environment: "node" } });
```

`apps/web/vite.config.ts`:
```ts
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const API = process.env.PM_API_URL ?? "http://127.0.0.1:8080";

/** Enforced on the built app (vite preview, then Caddy in stage 5). Dev injects <style>, so no CSP there. */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self' https://api.pwnedpasswords.com",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { target: "es2022" },
  server: { port: 5173, strictPort: true, proxy: { "/api": API } },
  preview: { port: 4173, strictPort: true, headers: SECURITY_HEADERS, proxy: { "/api": API } },
});
```

`apps/web/index.html`:
```html
<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="referrer" content="no-referrer" />
    <title>Менеджер паролей</title>
  </head>
  <body class="bg-surface text-fg antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

`apps/web/src/index.css`:
```css
@import "tailwindcss";
@import "@pm/ui/theme.css";
@source "../../../packages/shared/ui/src";

@media print {
  .no-print {
    display: none !important;
  }
}
```

В корневом `package.json` в `scripts` добавить `"test:e2e": "pnpm --filter @pm/web test:e2e"`. В корневой `.gitignore` добавить строки `test-results/` и `playwright-report/`.

Run: `pnpm install`

- [ ] **Step 2: Написать падающие модульные тесты**

`apps/web/test/t.test.ts`:
```ts
import { expect, test } from "vitest";
import { t } from "../src/i18n/t";

test("returns the Russian string and substitutes parameters", () => {
  expect(t("auth.login.title")).toBe("Вход");
  expect(t("error.rateLimited", { seconds: 30 })).toBe("Слишком много попыток, попробуйте через 30 с");
});

test("leaves unknown placeholders intact", () => {
  expect(t("error.rateLimited")).toBe("Слишком много попыток, попробуйте через {seconds} с");
});
```

`apps/web/test/errors.test.ts`:
```ts
import { ApiError, NetworkError, VaultLockedError, WrongPasswordError } from "@pm/client";
import { expect, test } from "vitest";
import { errorMessage } from "../src/lib/errors";

test("maps API and client errors to Russian messages", () => {
  expect(errorMessage(new ApiError(401, "invalid_credentials", "x", {}))).toBe(
    "Неверный email или пароль",
  );
  expect(errorMessage(new ApiError(429, "rate_limited", "x", { retryAfter: 12 }))).toBe(
    "Слишком много попыток, попробуйте через 12 с",
  );
  expect(errorMessage(new ApiError(429, "rate_limited", "x", {}))).toBe(
    "Слишком много попыток, попробуйте позже",
  );
  expect(errorMessage(new ApiError(403, "account_disabled", "x", {}))).toBe(
    "Аккаунт отключён администратором",
  );
  expect(errorMessage(new WrongPasswordError())).toBe("Неверный мастер-пароль");
  expect(errorMessage(new NetworkError(new TypeError("x")))).toBe("Сервер недоступен");
  expect(errorMessage(new VaultLockedError())).toBe("Хранилище заблокировано");
  expect(errorMessage(new Error("anything"))).toBe("Что-то пошло не так");
});
```

`apps/web/test/clipboard.test.ts`:
```ts
import { expect, test, vi } from "vitest";
import { createClipboard } from "../src/lib/clipboard";

test("clears the clipboard after the delay", async () => {
  vi.useFakeTimers();
  const writes: string[] = [];
  const clipboard = createClipboard({ writeText: async (t: string) => void writes.push(t) });
  await clipboard.copy("secret");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(writes).toEqual(["secret", ""]);
  vi.useRealTimers();
});

test("clipboard: a newer copy is not cleared by an older timer", async () => {
  vi.useFakeTimers();
  const writes: string[] = [];
  const clipboard = createClipboard({ writeText: async (t: string) => void writes.push(t) });
  await clipboard.copy("first");
  await vi.advanceTimersByTimeAsync(20_000);
  await clipboard.copy("second");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(writes).toEqual(["first", "second"]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(writes).toEqual(["first", "second", ""]);
  vi.useRealTimers();
});
```

`apps/web/test/return-to.test.ts`:
```ts
import { expect, test } from "vitest";
import { safeReturnTo } from "../src/lib/return-to";

test("accepts only same-origin absolute paths", () => {
  expect(safeReturnTo("/settings/devices")).toBe("/settings/devices");
  expect(safeReturnTo("/vault?item=abc")).toBe("/vault?item=abc");
  expect(safeReturnTo("//evil.example")).toBeNull();
  expect(safeReturnTo("https://evil.example")).toBeNull();
  expect(safeReturnTo("/\\evil.example")).toBeNull();
  expect(safeReturnTo("vault")).toBeNull();
  expect(safeReturnTo(null)).toBeNull();
  expect(safeReturnTo("/unlock")).toBeNull();
  expect(safeReturnTo("/login")).toBeNull();
});
```

`apps/web/test/access.test.ts`:
```ts
import type { VaultSnapshot } from "@pm/client";
import { expect, test } from "vitest";
import { decideAccess } from "../src/app/access";

const signedOut: VaultSnapshot = { state: "signed-out" };
const locked: VaultSnapshot = { state: "locked" };
const unlocked = (role: "user" | "admin" = "user") =>
  ({ state: "unlocked", role }) as unknown as VaultSnapshot;

test("signed-out pages", () => {
  expect(decideAccess({ need: "signed-out" }, signedOut, false)).toBeNull();
  expect(decideAccess({ need: "signed-out" }, locked, false)).toBe("/unlock");
  expect(decideAccess({ need: "signed-out" }, unlocked(), false)).toBe("/vault");
});

test("the two-factor step needs a pending sign-in", () => {
  expect(decideAccess({ need: "pending" }, signedOut, true)).toBeNull();
  expect(decideAccess({ need: "pending" }, signedOut, false)).toBe("/login");
  expect(decideAccess({ need: "pending" }, unlocked(), false)).toBe("/vault");
});

test("locked pages return to the requested address after unlocking", () => {
  expect(decideAccess({ need: "locked" }, locked, false)).toBeNull();
  expect(decideAccess({ need: "locked" }, signedOut, false)).toBe("/login");
  expect(decideAccess({ need: "locked", returnTo: "/audit" }, unlocked(), false)).toBe("/audit");
  expect(decideAccess({ need: "locked", returnTo: "//evil" }, unlocked(), false)).toBe("/vault");
});

test("unlocked pages remember where the user was going", () => {
  expect(decideAccess({ need: "unlocked", here: "/audit?x=1" }, locked, false)).toBe(
    "/unlock?returnTo=%2Faudit%3Fx%3D1",
  );
  expect(decideAccess({ need: "unlocked", here: "/audit" }, signedOut, false)).toBe("/login");
  expect(decideAccess({ need: "unlocked", here: "/audit" }, unlocked(), false)).toBeNull();
});

test("admin pages", () => {
  expect(decideAccess({ need: "admin", here: "/admin" }, unlocked("user"), false)).toBe("/vault");
  expect(decideAccess({ need: "admin", here: "/admin" }, unlocked("admin"), false)).toBeNull();
});
```

- [ ] **Step 3: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/web test`
Expected: FAIL: модули `../src/...` не найдены.

- [ ] **Step 4: Реализовать модули без UI**

`apps/web/src/i18n/ru.ts` (стартовый словарь; последующие задачи добавляют ключи **в этот же объект**):
```ts
export const ru = {
  "app.title": "Менеджер паролей",
  "app.loading": "Загрузка…",
  "nav.label": "Основная навигация",
  "nav.all": "Все записи",
  "nav.favorites": "Избранное",
  "nav.trash": "Корзина",
  "nav.audit": "Аудит",
  "nav.settings": "Настройки",
  "nav.admin": "Админка",
  "nav.lock": "Заблокировать",
  "nav.signOut": "Выйти",
  "nav.theme": "Тема",
  "theme.system": "Как в системе",
  "theme.light": "Светлая",
  "theme.dark": "Тёмная",
  "banner.offline": "Сервер недоступен. Изменения временно недоступны.",
  "auth.login.title": "Вход",
  "auth.unlock.title": "Хранилище заблокировано",
  "auth.twoFactor.title": "Двухфакторная аутентификация",
  "auth.register.title": "Регистрация",
  "vault.title": "Хранилище",
  "audit.title": "Аудит",
  "settings.title": "Настройки",
  "admin.title": "Админка",
  "common.show": "Показать",
  "common.hide": "Скрыть",
  "common.cancel": "Отмена",
  "common.save": "Сохранить",
  "common.delete": "Удалить",
  "common.close": "Закрыть",
  "common.copy": "Копировать",
  "common.done": "Готово",
  "error.invalidCredentials": "Неверный email или пароль",
  "error.invalidTwoFactor": "Неверный код",
  "error.rateLimited": "Слишком много попыток, попробуйте через {seconds} с",
  "error.rateLimitedLater": "Слишком много попыток, попробуйте позже",
  "error.accountDisabled": "Аккаунт отключён администратором",
  "error.invalidInvite": "Приглашение недействительно или истекло",
  "error.conflict": "Данные изменились на другом устройстве",
  "error.validation": "Проверьте введённые данные",
  "error.sessionExpired": "Сессия истекла, войдите снова",
  "error.twoFactorSetupRequired": "Администратор требует настроить двухфакторную аутентификацию",
  "error.forbidden": "Нет доступа",
  "error.notFound": "Не найдено",
  "error.server": "Ошибка сервера, попробуйте позже",
  "error.wrongPassword": "Неверный мастер-пароль",
  "error.network": "Сервер недоступен",
  "error.locked": "Хранилище заблокировано",
  "error.unlockInProgress": "Разблокировка уже выполняется",
  "error.unknown": "Что-то пошло не так",
} as const;
```

`apps/web/src/i18n/t.ts`:
```ts
import { ru } from "./ru";

export type MessageKey = keyof typeof ru;

/** Russian UI strings; `{name}` placeholders are filled from params and left as-is when missing. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return ru[key].replace(/\{(\w+)\}/g, (match, name: string) =>
    params && name in params ? String(params[name]) : match,
  );
}
```

`apps/web/src/lib/errors.ts`:
```ts
import {
  ApiError,
  NetworkError,
  UnlockInProgressError,
  VaultLockedError,
  WrongPasswordError,
} from "@pm/client";
import { type MessageKey, t } from "../i18n/t";

const BY_CODE: Partial<Record<ApiError["code"], MessageKey>> = {
  invalid_credentials: "error.invalidCredentials",
  invalid_two_factor: "error.invalidTwoFactor",
  account_disabled: "error.accountDisabled",
  invalid_invite: "error.invalidInvite",
  conflict: "error.conflict",
  validation_error: "error.validation",
  session_expired: "error.sessionExpired",
  two_factor_setup_required: "error.twoFactorSetupRequired",
  forbidden: "error.forbidden",
  not_found: "error.notFound",
};

/** The only way errors reach the user: a message, never the error object or its payload. */
export function errorMessage(error: unknown): string {
  if (error instanceof WrongPasswordError) return t("error.wrongPassword");
  if (error instanceof NetworkError) return t("error.network");
  if (error instanceof VaultLockedError) return t("error.locked");
  if (error instanceof UnlockInProgressError) return t("error.unlockInProgress");
  if (error instanceof ApiError) {
    if (error.code === "rate_limited") {
      const seconds = error.extra.retryAfter;
      return typeof seconds === "number" && seconds > 0
        ? t("error.rateLimited", { seconds })
        : t("error.rateLimitedLater");
    }
    const key = BY_CODE[error.code];
    return key ? t(key) : t("error.server");
  }
  return t("error.unknown");
}
```

`apps/web/src/lib/clipboard.ts`:
```ts
type Timers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const DEFAULT_TIMERS: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const CLIPBOARD_CLEAR_MS = 30_000;

/** Copies text and clears the clipboard later, unless something newer was copied meanwhile. */
export function createClipboard(
  clipboard: Pick<Clipboard, "writeText">,
  timers: Timers = DEFAULT_TIMERS,
  clearAfterMs = CLIPBOARD_CLEAR_MS,
) {
  let timer: unknown = null;
  return {
    async copy(text: string): Promise<void> {
      await clipboard.writeText(text);
      if (timer !== null) timers.clearTimeout(timer);
      timer = timers.setTimeout(() => {
        timer = null;
        void clipboard.writeText("").catch(() => {});
      }, clearAfterMs);
    },
  };
}

export const appClipboard = createClipboard({
  writeText: (text) => navigator.clipboard.writeText(text),
});
```

`apps/web/src/lib/return-to.ts`:
```ts
const AUTH_PAGES = ["/login", "/register", "/unlock", "/setup-2fa"];

/** Only same-origin paths, never back to an auth page (prevents open redirects and loops). */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return null;
  }
  const path = value.split(/[?#]/)[0] ?? "";
  if (AUTH_PAGES.some((page) => path === page || path.startsWith(`${page}/`))) return null;
  return value;
}
```

`apps/web/src/lib/theme.ts`:
```ts
export type Theme = "system" | "light" | "dark";
const KEY = "pm.theme";

export function getTheme(): Theme {
  const stored = localStorage.getItem(KEY);
  return stored === "light" || stored === "dark" ? stored : "system";
}

export function applyTheme(theme: Theme): void {
  const dark =
    theme === "dark" ||
    (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

export function setTheme(theme: Theme): void {
  if (theme === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, theme);
  applyTheme(theme);
}

/** Follows the OS setting while the user has not chosen a theme. */
export function watchSystemTheme(): () => void {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const listener = () => {
    if (getTheme() === "system") applyTheme("system");
  };
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
```

`apps/web/src/app/access.ts`:
```ts
import type { VaultSnapshot } from "@pm/client";
import { safeReturnTo } from "../lib/return-to";

export type AccessRequirement =
  | { need: "signed-out" }
  | { need: "pending" }
  | { need: "locked"; returnTo?: string | null }
  | { need: "unlocked"; here: string }
  | { need: "admin"; here: string };

/** Where to send the user instead, or null when the page may render. */
export function decideAccess(
  required: AccessRequirement,
  snapshot: VaultSnapshot,
  pendingSignIn: boolean,
): string | null {
  const state = snapshot.state;
  switch (required.need) {
    case "signed-out":
      return state === "signed-out" ? null : state === "locked" ? "/unlock" : "/vault";
    case "pending":
      if (state === "unlocked") return "/vault";
      return state === "signed-out" && pendingSignIn ? null : "/login";
    case "locked":
      if (state === "locked") return null;
      if (state === "signed-out") return "/login";
      return safeReturnTo(required.returnTo) ?? "/vault";
    case "unlocked":
    case "admin":
      if (state === "signed-out") return "/login";
      if (state === "locked") return `/unlock?returnTo=${encodeURIComponent(required.here)}`;
      if (required.need === "admin" && snapshot.role !== "admin") return "/vault";
      return null;
  }
}
```

- [ ] **Step 5: Запустить модульные тесты**

Run: `pnpm --filter @pm/web test`
Expected: PASS, 11 тестов.

- [ ] **Step 6: Провайдеры, маршрутизатор, оболочка**

`apps/web/src/vault/VaultProvider.tsx`:
```tsx
import {
  AuthService,
  createApiClient,
  localStorageTokenStore,
  type VaultSnapshot,
  VaultStore,
} from "@pm/client";
import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from "react";

const VaultContext = createContext<VaultStore | null>(null);

export function createAppStore(): VaultStore {
  const tokens = localStorageTokenStore(window.localStorage);
  const api = createApiClient({ baseUrl: "/api/v1", tokenStore: tokens });
  return new VaultStore({ api, auth: new AuthService(api, tokens), tokens });
}

export function VaultProvider({ store, children }: { store: VaultStore; children: ReactNode }) {
  useActivityTracking(store);
  return <VaultContext value={store}>{children}</VaultContext>;
}

export function useVaultStore(): VaultStore {
  const store = useContext(VaultContext);
  if (!store) throw new Error("useVaultStore must be used inside <VaultProvider>");
  return store;
}

export function useVault(): VaultSnapshot {
  const store = useVaultStore();
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** Activity resets auto-lock; focus and other tabs' session changes trigger a check; Ctrl+Shift+L locks. */
function useActivityTracking(store: VaultStore): void {
  useEffect(() => {
    const touch = () => store.touch();
    const focus = () => store.onFocus();
    const visibility = () => {
      if (document.visibilityState === "visible") store.onFocus();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.code === "KeyL") {
        event.preventDefault();
        store.lock("manual");
        return;
      }
      store.touch();
    };
    const storage = (event: StorageEvent) => {
      if (event.key === "pm.session" || event.key === null) store.onFocus();
    };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", keydown);
    window.addEventListener("focus", focus);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("focus", focus);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [store]);
}
```

**Проверить:** работает ли `store.onFocus()` в состоянии `locked` и `signed-out`.
- Если `onFocus` ничего не делает без открытой сессии, а другая вкладка вышла (токен удалён), заблокированная вкладка должна сама перейти в `signed-out`. Тогда в обработчике `storage` при `event.key === "pm.session" && event.newValue === null` и состоянии `locked` вызывайте `store.signOut()`. Метод безопасен: он сравнивает токен перед очисткой.
- Отметьте результат проверки в отчёте.

`apps/web/src/vault/sign-in-flow.tsx`:
```tsx
import type { TwoFactorMethod } from "@pm/api";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

export type PendingSignIn = {
  challengeToken: string;
  methods: TwoFactorMethod[];
  webauthnOptions?: unknown;
};

type SignInFlow = { flow: PendingSignIn | null; setFlow: (flow: PendingSignIn | null) => void };

const SignInFlowContext = createContext<SignInFlow | null>(null);

/** Kept in memory only: a reload on /login/2fa drops it and the guard sends the user to /login. */
export function SignInFlowProvider({ children }: { children: ReactNode }) {
  const [flow, setFlow] = useState<PendingSignIn | null>(null);
  const value = useMemo(() => ({ flow, setFlow }), [flow]);
  return <SignInFlowContext value={value}>{children}</SignInFlowContext>;
}

export function useSignInFlow(): SignInFlow {
  const value = useContext(SignInFlowContext);
  if (!value) throw new Error("useSignInFlow must be used inside <SignInFlowProvider>");
  return value;
}
```

`apps/web/src/app/guards.tsx`:
```tsx
import { Navigate, Outlet, useLocation, useSearchParams } from "react-router";
import { useSignInFlow } from "../vault/sign-in-flow";
import { useVault, useVaultStore } from "../vault/VaultProvider";
import { type AccessRequirement, decideAccess } from "./access";

function Guard({ required }: { required: AccessRequirement }) {
  const snapshot = useVault();
  const store = useVaultStore();
  const { flow } = useSignInFlow();
  const redirect = decideAccess(required, snapshot, flow !== null && store.isSignInPending());
  return redirect ? <Navigate to={redirect} replace /> : <Outlet />;
}

export const RequireSignedOut = () => <Guard required={{ need: "signed-out" }} />;
export const RequirePendingSignIn = () => <Guard required={{ need: "pending" }} />;

export function RequireLocked() {
  const [params] = useSearchParams();
  return <Guard required={{ need: "locked", returnTo: params.get("returnTo") }} />;
}

export function RequireUnlocked() {
  const location = useLocation();
  return <Guard required={{ need: "unlocked", here: location.pathname + location.search }} />;
}

export function RequireAdmin() {
  const location = useLocation();
  return <Guard required={{ need: "admin", here: location.pathname + location.search }} />;
}
```

`apps/web/src/app/Placeholder.tsx`:
```tsx
export function Placeholder({ title }: { title: string }) {
  return (
    <section className="p-6">
      <h1 className="font-semibold text-2xl">{title}</h1>
    </section>
  );
}
```

`apps/web/src/app/Sidebar.tsx` (Task 6 добавит папки):
```tsx
import { Button, Menu, MenuContent, MenuItem, MenuTrigger } from "@pm/ui";
import { Lock, LogOut, Palette } from "lucide-react";
import { NavLink } from "react-router";
import { t } from "../i18n/t";
import { setTheme } from "../lib/theme";
import { useVault, useVaultStore } from "../vault/VaultProvider";

const LINK =
  "block rounded-md px-3 py-2 text-sm text-fg hover:bg-surface-2 aria-[current=page]:bg-surface-2 aria-[current=page]:font-medium";

export function Sidebar() {
  const store = useVaultStore();
  const snapshot = useVault();
  const admin = snapshot.state === "unlocked" && snapshot.role === "admin";
  return (
    <nav aria-label={t("nav.label")} className="flex h-full flex-col gap-1 p-3">
      <NavLink to="/vault" end className={LINK}>
        {t("nav.all")}
      </NavLink>
      <NavLink to="/vault/favorites" className={LINK}>
        {t("nav.favorites")}
      </NavLink>
      <NavLink to="/vault/trash" className={LINK}>
        {t("nav.trash")}
      </NavLink>
      <NavLink to="/audit" className={LINK}>
        {t("nav.audit")}
      </NavLink>
      <NavLink to="/settings" className={LINK}>
        {t("nav.settings")}
      </NavLink>
      {admin ? (
        <NavLink to="/admin" className={LINK}>
          {t("nav.admin")}
        </NavLink>
      ) : null}
      <div className="mt-auto flex flex-col gap-1">
        <Menu>
          <MenuTrigger asChild>
            <Button variant="ghost" size="sm" className="justify-start">
              <Palette className="size-4" />
              {t("nav.theme")}
            </Button>
          </MenuTrigger>
          <MenuContent>
            <MenuItem onSelect={() => setTheme("system")}>{t("theme.system")}</MenuItem>
            <MenuItem onSelect={() => setTheme("light")}>{t("theme.light")}</MenuItem>
            <MenuItem onSelect={() => setTheme("dark")}>{t("theme.dark")}</MenuItem>
          </MenuContent>
        </Menu>
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => store.lock("manual")}>
          <Lock className="size-4" />
          {t("nav.lock")}
        </Button>
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => void store.signOut()}>
          <LogOut className="size-4" />
          {t("nav.signOut")}
        </Button>
      </div>
    </nav>
  );
}
```

`apps/web/src/app/AppShell.tsx`:
```tsx
import { Banner } from "@pm/ui";
import { Outlet } from "react-router";
import { t } from "../i18n/t";
import { useVault } from "../vault/VaultProvider";
import { Sidebar } from "./Sidebar";

export function AppShell() {
  const snapshot = useVault();
  const offline = snapshot.state === "unlocked" && !snapshot.online;
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="no-print border-border border-b md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <Sidebar />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        {offline ? (
          <Banner tone="warning" className="m-4">
            {t("banner.offline")}
          </Banner>
        ) : null}
        <Outlet />
      </main>
    </div>
  );
}
```

`apps/web/src/app/RootLayout.tsx`:
```tsx
import { Outlet } from "react-router";

export function RootLayout() {
  return <Outlet />;
}
```

`apps/web/src/app/router.tsx` (временные страницы заменяются в задачах 4–9):
```tsx
import { createBrowserRouter, Navigate } from "react-router";
import { t } from "../i18n/t";
import { AppShell } from "./AppShell";
import {
  RequireAdmin,
  RequireLocked,
  RequirePendingSignIn,
  RequireSignedOut,
  RequireUnlocked,
} from "./guards";
import { Placeholder } from "./Placeholder";
import { RootLayout } from "./RootLayout";

export function createRouter() {
  return createBrowserRouter([
    {
      element: <RootLayout />,
      children: [
        { path: "/", element: <Navigate to="/vault" replace /> },
        {
          element: <RequireSignedOut />,
          children: [
            { path: "/login", element: <Placeholder title={t("auth.login.title")} /> },
            { path: "/register", element: <Placeholder title={t("auth.register.title")} /> },
          ],
        },
        {
          element: <RequirePendingSignIn />,
          children: [
            { path: "/login/2fa", element: <Placeholder title={t("auth.twoFactor.title")} /> },
          ],
        },
        {
          element: <RequireLocked />,
          children: [{ path: "/unlock", element: <Placeholder title={t("auth.unlock.title")} /> }],
        },
        {
          element: <RequireUnlocked />,
          children: [
            {
              element: <AppShell />,
              children: [
                { path: "/vault", element: <Placeholder title={t("vault.title")} /> },
                { path: "/vault/favorites", element: <Placeholder title={t("nav.favorites")} /> },
                { path: "/vault/folder/:folderId", element: <Placeholder title={t("vault.title")} /> },
                { path: "/vault/trash", element: <Placeholder title={t("nav.trash")} /> },
                { path: "/audit", element: <Placeholder title={t("audit.title")} /> },
                { path: "/settings/*", element: <Placeholder title={t("settings.title")} /> },
                {
                  element: <RequireAdmin />,
                  children: [{ path: "/admin/*", element: <Placeholder title={t("admin.title")} /> }],
                },
              ],
            },
          ],
        },
        { path: "*", element: <Navigate to="/" replace /> },
      ],
    },
  ]);
}
```

`apps/web/src/app/App.tsx`:
```tsx
import type { VaultStore } from "@pm/client";
import { ToastProvider } from "@pm/ui";
import { useState } from "react";
import { RouterProvider } from "react-router";
import { SignInFlowProvider } from "../vault/sign-in-flow";
import { VaultProvider } from "../vault/VaultProvider";
import { createRouter } from "./router";

export function App({ store }: { store: VaultStore }) {
  const [router] = useState(createRouter);
  return (
    <VaultProvider store={store}>
      <SignInFlowProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </SignInFlowProvider>
    </VaultProvider>
  );
}
```

`apps/web/src/main.tsx`:
```tsx
import "./index.css";
import { initCrypto } from "@pm/crypto";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { applyTheme, getTheme, watchSystemTheme } from "./lib/theme";
import { createAppStore } from "./vault/VaultProvider";

applyTheme(getTheme());
watchSystemTheme();
await initCrypto();

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(
  <StrictMode>
    <App store={createAppStore()} />
  </StrictMode>,
);
```

Run: `pnpm --filter @pm/web build`
Expected: сборка проходит. Предупреждение Vite о размере чанка допустимо: его даёт libsodium, разбиение на чанки не требуется.

- [ ] **Step 7: Инфраструктура E2E**

`apps/web/e2e/backend.ts` (запускается Playwright через `tsx`; поднимает PostgreSQL и API и выдаёт инвайты тестам):
```ts
import { createServer } from "node:http";
import { startTestDatabase, startTestServer } from "@pm/server/testing";

export const API_PORT = 8787;
export const CONTROL_PORT = 8788;

const database = await startTestDatabase();
const server = await startTestServer({
  databaseUrl: database.url,
  port: API_PORT,
  webauthnOrigin: "http://localhost:4173",
  authRateLimitMax: 10_000,
});

/** Test-only control channel on localhost: invites for new test users. */
const control = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${CONTROL_PORT}`);
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200).end("ok");
    return;
  }
  if (req.method === "POST" && url.pathname === "/invite") {
    const role = url.searchParams.get("role") === "admin" ? "admin" : "user";
    server
      .createInvite(role)
      .then((token) => {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token }));
      })
      .catch(() => res.writeHead(500).end());
    return;
  }
  res.writeHead(404).end();
});
control.listen(CONTROL_PORT, "127.0.0.1");

async function shutdown() {
  control.close();
  await server.close();
  await database.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
```

`apps/web/playwright.config.ts`:
```ts
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm exec tsx e2e/backend.ts",
      url: "http://127.0.0.1:8788/health",
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: "pipe",
    },
    {
      command: "pnpm exec vite build && pnpm exec vite preview",
      url: "http://localhost:4173",
      reuseExistingServer: false,
      timeout: 180_000,
      env: { PM_API_URL: "http://127.0.0.1:8787" },
    },
  ],
});
```

`apps/web/e2e/helpers.ts`:
```ts
import { createHmac } from "node:crypto";
import { type BrowserContext, test as base, expect, type Page } from "@playwright/test";

export { expect };

export const PASSWORD = "Correct-Horse-Battery-Staple-2026";
let counter = 0;
export const uniqueEmail = (prefix = "user") =>
  `${prefix}-${Date.now()}-${counter++}-${Math.floor(Math.random() * 1e6)}@example.com`;

const HIBP = "https://api.pwnedpasswords.com/**";

/** Fails the test on page errors and console errors (except plain 4xx "Failed to load resource"). */
export async function guardContext(context: BrowserContext): Promise<string[]> {
  const errors: string[] = [];
  context.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      errors.push(message.text());
    }
  });
  context.on("weberror", (error) => errors.push(`pageerror: ${error.error().message}`));
  await context.route(HIBP, (route) =>
    route.fulfill({ status: 200, contentType: "text/plain", body: "" }),
  );
  return errors;
}

export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ context }, use) => {
      const errors = await guardContext(context);
      await use(errors);
      expect(errors, "console errors").toEqual([]);
    },
    { auto: true },
  ],
});

export async function invite(role: "user" | "admin" = "user"): Promise<string> {
  const response = await fetch(`http://127.0.0.1:8788/invite?role=${role}`, { method: "POST" });
  if (!response.ok) throw new Error(`invite failed: ${response.status}`);
  return ((await response.json()) as { token: string }).token;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.replace(/[\s=]/g, "").toUpperCase()) {
    value = ((value << 5) | BASE32.indexOf(char)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const totpStep = (timeMs = Date.now()) => Math.floor(timeMs / 30_000);

export function totpCode(secret: string, timeMs = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(totpStep(timeMs)));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  return ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

/** A code from a step later than `afterStep` (the server refuses replayed steps). */
export async function freshTotp(secret: string, afterStep: number): Promise<string> {
  while (totpStep() <= afterStep) await new Promise((r) => setTimeout(r, 500));
  return totpCode(secret);
}

export async function addVirtualAuthenticator(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "usb",
      hasResidentKey: false,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}
```

`apps/web/e2e/smoke.spec.ts`:
```ts
import { expect, test } from "./helpers";

test("redirects to login and serves strict security headers", async ({ page }) => {
  const response = await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "Вход" })).toBeVisible();
  const headers = response?.headers() ?? {};
  expect(headers["content-security-policy"]).toContain("style-src 'self'");
  expect(headers["content-security-policy"]).toContain("script-src 'self' 'wasm-unsafe-eval'");
  expect(headers["x-frame-options"]).toBe("DENY");
});

test("the API is reachable through the preview proxy", async ({ request }) => {
  const response = await request.get("/api/v1/health");
  expect(response.ok()).toBe(true);
});
```

Run: `pnpm --filter @pm/web exec playwright install chromium && pnpm --filter @pm/web test:e2e`
Expected: PASS, 2 теста.

Если `tsx` не может импортировать `@pm/server/testing` из `apps/web`, проверьте, что `@pm/server` есть в `devDependencies` и `pnpm install` выполнен. Если импорт всё равно не проходит, запускайте `backend.ts` из корня пакета сервера командой `pnpm --filter @pm/server exec tsx ../../apps/web/e2e/backend.ts` и укажите это в отчёте.

- [ ] **Step 8: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck && pnpm --filter @pm/web test
git add apps/web package.json .gitignore pnpm-lock.yaml
git commit -m "feat(web): app scaffold with guards, i18n, clipboard, providers and Playwright E2E harness"
```

---
### Task 4: экраны входа, 2FA, регистрации и разблокировки

**Files:**
- Create: `apps/web/src/features/auth/{LoginPage.tsx,TwoFactorPage.tsx,TwoFactorForm.tsx,RegisterPage.tsx,EmergencySheet.tsx,UnlockPage.tsx,StrengthMeter.tsx}`
- Create: `apps/web/src/vault/use-account.ts`
- Modify: `apps/web/src/i18n/ru.ts`, `apps/web/src/app/router.tsx`, `apps/web/src/app/AppShell.tsx`
- Test: `apps/web/e2e/auth.spec.ts`

**Interfaces:**
- Consumes:
  - `VaultStore.signIn`, `completeTwoFactor`, `cancelSignIn`, `unlock`, `signOut` and `auth.register`;
  - `useSignInFlow`, `errorMessage`, `safeReturnTo`, `t`;
  - from `@pm/vault`: `passwordStrength`, `hibpCount`;
  - from `@simplewebauthn/browser`: `startAuthentication`;
  - from `@pm/ui`: the components.
- Produces:
  - `TwoFactorForm({ methods, webauthnOptions?, onSubmit(submission): Promise<void> })` — also reused by `ReauthDialog` in Task 8.
  - `StrengthMeter({ password, userInputs })` — also reused by password change in Task 8.
  - `useAccount(): { account: AccountResponse | null; reload(): Promise<void> }` — loads `store.api.account()` while the vault is unlocked.

**Behaviour** (spec 6.1 and 6.2: «Регистрация», «Вход»):

- **`/login`:**
  - Fields: `Email` and `Мастер-пароль`, plus a checkbox `Запомнить email` (`pm.rememberEmail` / `pm.lastEmail`; email is pre-filled while the box is on). Button: `Войти`.
  - Calls `store.signIn(email, password, { name: <browser name from navigator.userAgent, ≤ 100 chars>, type: "web" })`.
  - If the result is `two_factor_required`: `setFlow({...})`, then `navigate("/login/2fa")`.
  - Errors go through `errorMessage`, shown as `role="alert"` under the form.
  - If the error is `two_factor_setup_required`: `navigate("/setup-2fa")` (the page is built in Task 9; until then the route may not exist).
  - The password field is cleared after every attempt.
- **`/login/2fa`:**
  - Radio group `Способ`, options limited to those in `flow.methods`, in this order: `Код из приложения` (totp), `Ключ безопасности` (webauthn), `Код восстановления` (recovery).
  - totp / recovery: field `Код`, button `Подтвердить`.
  - webauthn: button `Использовать ключ`, which calls `startAuthentication({ optionsJSON: flow.webauthnOptions as PublicKeyCredentialRequestOptionsJSON })` and sends the response as `{ method: "webauthn", assertion }`.
  - Calls `store.completeTwoFactor(flow.challengeToken, submission)`. On success: `setFlow(null)`. The guard then sends the user to `/vault`.
  - A wrong code shows `Неверный код` and lets the user retry.
  - Button `Отмена`: `store.cancelSignIn()`, `setFlow(null)`, go to `/login`.
- **`/register?invite=<token>`:**
  - Fields: `Email`, `Мастер-пароль`, `Повторите мастер-пароль`, plus `StrengthMeter`.
  - Checkbox `Я понимаю, что мастер-пароль нельзя восстановить`. Button `Создать аккаунт`.
  - The button is disabled unless all of these hold: password ≥ 12 characters, `passwordStrength(password, [email]) ≥ 3`, both passwords match, the checkbox is ticked.
  - The mismatch error under the repeat field reads `Пароли не совпадают`.
  - On blur of the password field, call `hibpCount`. If it returns > 0, show the warning `Этот пароль найден в утечках. Лучше выбрать другой.` Registration stays allowed. On a network error, show nothing.
  - With no `invite` in the address, show `Нужна ссылка-приглашение от администратора` instead of the form.
  - On success (`store.auth.register`), show the emergency sheet `EmergencySheet` (heading `Аварийный лист`) on the same page:
    - email;
    - server address (`location.origin`);
    - an empty line `Мастер-пароль: ________________`;
    - the warning `Храните лист в надёжном месте. Восстановить мастер-пароль невозможно.`;
    - buttons `Распечатать` (`window.print()`) and `Продолжить`.
  - `Продолжить` signs in with the same email and password (`store.signIn`; a fresh account has no 2FA). The password stays in component state only until this moment, then the state is cleared.
- **`/unlock`:**
  - Heading `Хранилище заблокировано`.
  - Reason text: `timeout` → `Хранилище заблокировано из-за бездействия`; `password-changed` → `Мастер-пароль был изменён на другом устройстве`.
  - Field `Мастер-пароль`, button `Разблокировать`, and a link-style button `Выйти` (`store.signOut()`).
  - Error `WrongPasswordError` → `Неверный мастер-пароль`.
  - After unlocking, the guard returns the user to `returnTo` (already implemented in `RequireLocked`).
- **`StrengthMeter`:**
  - Element `role="meter"` with `aria-label="Надёжность пароля"`, `aria-valuemin=0`, `aria-valuemax=4`, `aria-valuenow=<score>`.
  - Score labels: 0–1 `Слабый`, 2 `Средний`, 3 `Хороший`, 4 `Надёжный`.
  - Debounce of 200 ms; the score is computed asynchronously.
- **2FA banner in `AppShell`:** if `useAccount().account?.twoFactor` has neither TOTP nor a key, show the banner `Настройте двухфакторную аутентификацию` with a link-style button `Настроить` → `/settings/security`.

All strings go into `ru.ts` (keys of your choice under the `auth.*` and `banner.*` prefixes); the texts are verbatim as above. In the router, replace the placeholders for `/login`, `/login/2fa`, `/register` and `/unlock`.

- [ ] **Step 1: Написать E2E-тесты**

`apps/web/e2e/auth-helpers.ts` (общие шаги для всех спецификаций):
```ts
import type { Page } from "@playwright/test";
import { expect, invite, PASSWORD, uniqueEmail } from "./helpers";

export async function registerUser(
  page: Page,
  opts: { email?: string; password?: string; role?: "user" | "admin"; inviteToken?: string } = {},
): Promise<{ email: string; password: string }> {
  const email = opts.email ?? uniqueEmail(opts.role ?? "user");
  const password = opts.password ?? PASSWORD;
  const token = opts.inviteToken ?? (await invite(opts.role));
  await page.goto(`/register?invite=${encodeURIComponent(token)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Мастер-пароль", { exact: true }).fill(password);
  await page.getByLabel("Повторите мастер-пароль").fill(password);
  await page.getByRole("checkbox", { name: "Я понимаю, что мастер-пароль нельзя восстановить" }).check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(page.getByRole("heading", { name: "Аварийный лист" })).toBeVisible();
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page).toHaveURL(/\/vault/);
  return { email, password };
}

export async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Мастер-пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/login/);
}

export async function unlock(page: Page, password: string): Promise<void> {
  await page.getByLabel("Мастер-пароль").fill(password);
  await page.getByRole("button", { name: "Разблокировать" }).click();
}
```

`apps/web/e2e/auth.spec.ts`:
```ts
import { registerUser, signIn, signOut, unlock } from "./auth-helpers";
import { expect, invite, PASSWORD, test, uniqueEmail } from "./helpers";

test("registers by invite, shows the emergency sheet and an empty vault", async ({ page }) => {
  const email = uniqueEmail();
  await page.goto(`/register?invite=${encodeURIComponent(await invite())}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Мастер-пароль", { exact: true }).fill("short");
  await page.getByLabel("Повторите мастер-пароль").fill("short");
  await page.getByRole("checkbox", { name: "Я понимаю, что мастер-пароль нельзя восстановить" }).check();
  await expect(page.getByRole("button", { name: "Создать аккаунт" })).toBeDisabled();
  await page.getByLabel("Мастер-пароль", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Повторите мастер-пароль").fill(`${PASSWORD}x`);
  await expect(page.getByText("Пароли не совпадают")).toBeVisible();
  await page.getByLabel("Повторите мастер-пароль").fill(PASSWORD);
  await expect(page.getByRole("meter", { name: "Надёжность пароля" })).toHaveAttribute(
    "aria-valuenow",
    "4",
  );
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  const sheet = page.getByRole("heading", { name: "Аварийный лист" });
  await expect(sheet).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await expect(page.getByText("http://localhost:4173")).toBeVisible();
  await page.getByRole("button", { name: "Продолжить" }).click();
  await expect(page).toHaveURL(/\/vault$/);
  await expect(page.getByText("Настройте двухфакторную аутентификацию")).toBeVisible();
});

test("a register link without an invite explains what is needed", async ({ page }) => {
  await page.goto("/register");
  await expect(page.getByText("Нужна ссылка-приглашение от администратора")).toBeVisible();
});

test("a wrong password shows an error, the right one signs in", async ({ page }) => {
  const { email, password } = await registerUser(page);
  await signOut(page);
  await signIn(page, email, "definitely-not-the-password");
  await expect(page.getByRole("alert")).toHaveText("Неверный email или пароль");
  await expect(page.getByLabel("Мастер-пароль")).toHaveValue("");
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/vault/);
});

test("a reload locks the vault; unlocking returns to the same address", async ({ page }) => {
  const { password } = await registerUser(page);
  await page.goto("/audit");
  await expect(page).toHaveURL(/\/unlock\?returnTo=%2Faudit/);
  await expect(page.getByRole("heading", { name: "Хранилище заблокировано" })).toBeVisible();
  await unlock(page, "wrong master password");
  await expect(page.getByRole("alert")).toHaveText("Неверный мастер-пароль");
  await unlock(page, password);
  await expect(page).toHaveURL(/\/audit$/);
});

test("a reload on the two-factor step goes back to login", async ({ page }) => {
  await page.goto("/login/2fa");
  await expect(page).toHaveURL(/\/login$/);
});

test("signing out in one tab sends the other tab to login", async ({ context }) => {
  const first = await context.newPage();
  const { password } = await registerUser(first);
  const second = await context.newPage();
  await second.goto("/vault");
  await unlock(second, password);
  await expect(second).toHaveURL(/\/vault/);
  await signOut(first);
  await expect(second).toHaveURL(/\/login/, { timeout: 15_000 });
});
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/web test:e2e -- auth.spec.ts`
Expected: FAIL. На страницах-заглушках нет полей.

- [ ] **Step 3: Реализовать экраны**

Реализуйте поведение, описанное выше. Указания:
- Формы отправляются через `<form onSubmit>` с `event.preventDefault()`. Кнопка `type="submit"`, во время запроса `loading`.
- Все строки берутся через `t()`, новые ключи добавляются в `ru.ts`.
- Мастер-пароль хранится только в локальном `useState` и очищается (`setPassword("")`) после каждой попытки.
- `TwoFactorForm` — отдельный компонент без навигации; страница отвечает за `flow` и переходы.

Run: `pnpm --filter @pm/web test:e2e -- auth.spec.ts`
Expected: PASS, 6 тестов, консоль чистая.

- [ ] **Step 4: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck && pnpm --filter @pm/web test
git add apps/web
git commit -m "feat(web): sign-in, two-factor, invite registration with emergency sheet, and unlock"
```

---

### Task 5: хранилище — список, поиск, карточка, редактор, генератор, конфликты

**Files:**
- Create: `apps/web/src/features/vault/{VaultPage.tsx,ItemList.tsx,ItemView.tsx,ItemEditor.tsx,GeneratorPopover.tsx,TotpCode.tsx,ConflictDialog.tsx,item-filter.ts}`
- Modify: `apps/web/src/i18n/ru.ts`, `apps/web/src/app/router.tsx`
- Test: `apps/web/test/item-filter.test.ts`, `apps/web/e2e/vault.spec.ts`

**Interfaces:**
- Consumes:
  - `VaultStore.createItem`, `updateItem(id, payload, folderId, expectedRevision)` (Task 1), `trashItem`, `resolveConflict`, `ConflictError`, `VaultItem`;
  - from `@pm/vault`: `generatePassword`, `generatePassphrase`, `DEFAULT_PASSWORD_OPTIONS`, `DEFAULT_PASSPHRASE_OPTIONS`, `parseTotpSecret`, `totpNow`, `TotpError`, `ItemPayload`;
  - `appClipboard`, `errorMessage`, from `@pm/ui`.
- Produces:
  - `filterItems(items: VaultItem[], view: VaultView, query: string, folderId?: string): VaultItem[]`, where `VaultView = "all" | "favorites" | "folder" | "trash"`;
  - `VaultPage({ view })`, mounted on the four `/vault*` routes. Task 6 adds the trash actions and folders.

**Behaviour** (spec 6.2: «Список записей», «Карточка записи», «Конфликт», «Буфер обмена»):

- **`filterItems`.** Matching:
  - by the payload's `name`, `login.username` and every `login.uris[].uri`;
  - case-insensitive via `toLocaleLowerCase("ru")`, after `trim()` of the query;
  - an empty query matches everything.

  Views:
  - `all`, `favorites` and `folder` include only items with `deletedAt === null`;
  - `trash` includes only items with `deletedAt !== null`;
  - `favorites` keeps items with `payload.favorite`;
  - `folder` keeps items with `folderId === folderId`.

  Corrupt items (`status: "corrupt"`) appear only in `all` and `trash`, and are not matched by a non-empty query. Sort: favourites first, then by `name` (`localeCompare(…, "ru")`); a corrupt item's name is treated as an empty string.
- **Layout.** Two panes: the list and the item card. The selected item lives in `?item=<id>`. On narrow screens one pane is shown at a time.
- **List:**
  - Search field `Поиск`.
  - Button `Новая запись` opens a menu with `Логин` and `Заметка`.
  - The list `role="list"` with `aria-label="Записи"`. Each entry is a link (`<Link to=?item=id>`) whose accessible name starts with the item name; the login is shown in a secondary line.
  - Empty states: an empty vault shows `Хранилище пусто`; no search matches shows `Ничего не найдено`.
- **Item card, view mode:**
  - Heading (`<h2>`) is the item name.
  - Login field with button `Копировать логин`.
  - Password shown as `••••••••`, with buttons `Показать пароль` / `Скрыть пароль` and `Копировать пароль`.
  - If `totp` is set: `TotpCode` shows the 6/8-digit code, a ring `role="progressbar"` with `aria-label="Секунд до смены кода"` (`aria-valuenow` = seconds left), and a button `Копировать код`. The code updates every second.
  - Each URL is a link that opens in a new tab with `rel="noopener noreferrer"` and `target="_blank"`.
  - The note; created and modified dates (`toLocaleString("ru")`).
  - Disclosure button `История паролей` (only when the history is non-empty). It expands a region `data-testid="password-history"`: a list of masked passwords with `Показать` and `Копировать` buttons, and the change date.
  - Buttons `Редактировать` and `В корзину`.
  - Every copy goes through `appClipboard.copy`, followed by the toast `Скопировано, очистится через 30 с`.
- **Editor** (create and edit):
  - Fields: `Название` (required, error `Укажите название`), `Логин`, `Пароль` (`PasswordField` with `showLabel`/`hideLabel` = `Показать`/`Скрыть`), and a button `Сгенерировать пароль` that opens the `GeneratorPopover`.
  - URL list: a field `URL` per entry, a `Сопоставление` select per entry with options `Домен` (domain), `Хост` (host), `Точный адрес` (exact) and `Никогда` (never), and a button `Добавить URL`. A new entry's match defaults to `settings.defaultUriMatch`.
  - `TOTP-секрет`: validated with `parseTotpSecret` when non-empty; error `Неверный TOTP-секрет`.
  - `Заметка` (textarea).
  - `Папка` (`SelectField`: `Без папки` plus the live folders by name).
  - Checkbox `Избранное`.
  - Buttons `Сохранить` and `Отмена`.
  - A note shows only `Название`, `Заметка`, `Папка` and `Избранное`.
  - When editing, `expectedRevision` = the item revision at the moment the editor was opened.
  - When the vault is `online: false`, `Сохранить` is disabled.
- **`GeneratorPopover`** (Radix Popover, not inside a Dialog):
  - Tabs-radio `Пароль` / `Фраза`.
  - Password options: field `Длина` (8–128), checkboxes `Строчные`, `Заглавные`, `Цифры`, `Символы` and `Без похожих символов`.
  - Passphrase options: `Количество слов` (3–10), `Разделитель`, checkboxes `С заглавной буквы` and `Добавить цифру`.
  - Preview, button `Обновить`, and button `Использовать`, which writes the value into the `Пароль` field and closes the popover.
- **`ConflictDialog`** (`Dialog`, title `Запись изменена на другом устройстве`):
  - Short summary of the differences: name, login, server change date.
  - Buttons `Оставить мою` (`resolveConflict(error, "mine")`) and `Взять серверную` (`resolveConflict(error, "theirs")`).
  - The `ConflictError` object is kept only in component state; it is never logged or serialised.

- [ ] **Step 1: Написать падающие тесты**

`apps/web/test/item-filter.test.ts`:
```ts
import type { VaultItem } from "@pm/client";
import { expect, test } from "vitest";
import { filterItems } from "../src/features/vault/item-filter";

const base = { type: "login" as const, revision: 1, createdAt: "", updatedAt: "" };
function login(id: string, name: string, extra: Partial<{ favorite: boolean; folderId: string | null; deletedAt: string | null; username: string; uri: string }> = {}): VaultItem {
  return {
    ...base,
    id,
    folderId: extra.folderId ?? null,
    deletedAt: extra.deletedAt ?? null,
    status: "ok",
    payload: {
      schemaVersion: 1,
      type: "login",
      name,
      favorite: extra.favorite ?? false,
      login: {
        username: extra.username ?? "",
        uris: extra.uri ? [{ uri: extra.uri, match: "domain" }] : [],
      },
      passwordHistory: [],
    },
  } as VaultItem;
}
const corrupt = { ...base, id: "c", folderId: null, deletedAt: null, status: "corrupt" } as VaultItem;

const items = [
  login("1", "Почта", { username: "alice", uri: "https://mail.example.com" }),
  login("2", "Банк", { favorite: true, folderId: "f1" }),
  login("3", "Старьё", { deletedAt: "2026-01-01T00:00:00.000Z" }),
  corrupt,
];
const ids = (list: VaultItem[]) => list.map((i) => i.id);

test("search is case-insensitive in Cyrillic and covers login and URL", () => {
  expect(ids(filterItems(items, "all", "почта"))).toEqual(["1"]);
  expect(ids(filterItems(items, "all", " ALICE "))).toEqual(["1"]);
  expect(ids(filterItems(items, "all", "mail.example"))).toEqual(["1"]);
});

test("views", () => {
  expect(ids(filterItems(items, "all", ""))).toEqual(["2", "c", "1"]);
  expect(ids(filterItems(items, "favorites", ""))).toEqual(["2"]);
  expect(ids(filterItems(items, "folder", "", "f1"))).toEqual(["2"]);
  expect(ids(filterItems(items, "trash", ""))).toEqual(["3"]);
});
```
Порядок в `all` такой: сначала избранное («Банк»), затем пустое имя повреждённой записи, затем «Почта». Пустая строка при `localeCompare` идёт первой.

`apps/web/e2e/vault-helpers.ts`:
```ts
import type { Page } from "@playwright/test";
import { expect } from "./helpers";

export async function createLogin(
  page: Page,
  item: { name: string; username?: string; password?: string; uri?: string; folder?: string },
): Promise<void> {
  await page.getByRole("button", { name: "Новая запись" }).click();
  await page.getByRole("menuitem", { name: "Логин" }).click();
  await page.getByLabel("Название").fill(item.name);
  await page.getByLabel("Логин", { exact: true }).fill(item.username ?? "alice");
  if (item.password) await page.getByLabel("Пароль", { exact: true }).fill(item.password);
  if (item.uri) await page.getByLabel("URL").first().fill(item.uri);
  if (item.folder) await page.getByLabel("Папка").selectOption({ label: item.folder });
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 2, name: item.name })).toBeVisible();
}

export function itemLink(page: Page, name: string) {
  return page.getByRole("list", { name: "Записи" }).getByRole("link", { name: new RegExp(`^${name}`) });
}
```

`apps/web/e2e/vault.spec.ts`:
```ts
import { registerUser, unlock } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin, itemLink } from "./vault-helpers";

test("creates a login with the generator, finds it, copies the password and keeps history", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await registerUser(page);
  await expect(page.getByText("Хранилище пусто")).toBeVisible();
  await page.getByRole("button", { name: "Новая запись" }).click();
  await page.getByRole("menuitem", { name: "Логин" }).click();
  await page.getByLabel("Название").fill("Почта");
  await page.getByLabel("Логин", { exact: true }).fill("alice");
  await page.getByRole("button", { name: "Сгенерировать пароль" }).click();
  await page.getByLabel("Длина").fill("24");
  await page.getByRole("button", { name: "Использовать" }).click();
  const generated = await page.getByLabel("Пароль", { exact: true }).inputValue();
  expect(generated).toHaveLength(24);
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Почта" })).toBeVisible();

  await createLogin(page, { name: "Банк", password: "bank-pass-1" });
  await page.getByLabel("Поиск").fill("почта");
  await expect(page.getByRole("list", { name: "Записи" }).getByRole("link")).toHaveCount(1);
  await itemLink(page, "Почта").click();

  await page.getByRole("button", { name: "Копировать пароль" }).click();
  await expect(page.getByText("Скопировано, очистится через 30 с").first()).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(generated);

  await page.getByRole("button", { name: "Редактировать" }).click();
  await page.getByLabel("Пароль", { exact: true }).fill("a-brand-new-password-2026");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("button", { name: "История паролей" }).click();
  const history = page.getByTestId("password-history");
  await history.getByRole("button", { name: "Показать" }).click();
  await expect(history).toContainText(generated);
});

test("shows a live TOTP code for a login with a secret", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("button", { name: "Новая запись" }).click();
  await page.getByRole("menuitem", { name: "Логин" }).click();
  await page.getByLabel("Название").fill("С кодом");
  await page.getByLabel("TOTP-секрет").fill("not base32 !");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Неверный TOTP-секрет")).toBeVisible();
  await page.getByLabel("TOTP-секрет").fill("JBSWY3DPEHPK3PXP");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("progressbar", { name: "Секунд до смены кода" })).toBeVisible();
  await expect(page.getByTestId("totp-code")).toHaveText(/^\d{3}\s?\d{3}$/);
});

test("editing a record changed in another tab offers to keep mine", async ({ context }) => {
  const a = await context.newPage();
  const { password } = await registerUser(a);
  await createLogin(a, { name: "Общая", password: "p0" });
  const b = await context.newPage();
  await b.goto("/vault");
  await unlock(b, password);
  await itemLink(b, "Общая").click();
  await b.getByRole("button", { name: "Редактировать" }).click();

  await a.getByRole("button", { name: "Редактировать" }).click();
  await a.getByLabel("Название").fill("Изменено в A");
  await a.getByRole("button", { name: "Сохранить" }).click();
  await expect(a.getByRole("heading", { level: 2, name: "Изменено в A" })).toBeVisible();

  await b.getByLabel("Название").fill("Изменено в B");
  await b.getByRole("button", { name: "Сохранить" }).click();
  await expect(b.getByRole("dialog", { name: "Запись изменена на другом устройстве" })).toBeVisible();
  await b.getByRole("button", { name: "Оставить мою" }).click();
  await expect(b.getByRole("heading", { level: 2, name: "Изменено в B" })).toBeVisible();

  await a.reload();
  await unlock(a, password);
  await itemLink(a, "Изменено в B").click();
  await expect(a.getByRole("heading", { level: 2, name: "Изменено в B" })).toBeVisible();
});

test("after locking, going back does not reveal the record", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Секрет", password: "top-secret-value" });
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await expect(page).toHaveURL(/\/unlock/);
  await page.goBack();
  await expect(page).toHaveURL(/\/unlock/);
  await expect(page.getByText("Секрет")).toHaveCount(0);
});
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/web test && pnpm --filter @pm/web test:e2e -- vault.spec.ts`
Expected: FAIL. Нет модуля `item-filter`, на страницах заглушки.

- [ ] **Step 3: Реализовать**

Реализуйте `filterItems` и экраны по описанию выше. `VaultPage` выводит `view` из маршрута, `folderId` из `useParams()`, а выбранную запись из `?item=`. Вид `trash` в этой задаче показывает список; действия корзины добавит Task 6.

Run: `pnpm --filter @pm/web test && pnpm --filter @pm/web test:e2e -- vault.spec.ts auth.spec.ts`
Expected: PASS, консоль чистая.

- [ ] **Step 4: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/web
git commit -m "feat(web): vault list, search, item card and editor with generator, TOTP codes and conflict resolution"
```

---

### Task 6: папки, избранное, корзина, повреждённые записи

**Files:**
- Create: `apps/web/src/features/vault/FolderDialogs.tsx`
- Modify: `apps/web/src/app/Sidebar.tsx`, `apps/web/src/features/vault/{VaultPage.tsx,ItemView.tsx,ItemList.tsx}`, `apps/web/src/i18n/ru.ts`
- Test: `apps/web/e2e/folders-trash.spec.ts`

**Interfaces:**
- Consumes: `VaultStore.createFolder`, `renameFolder`, `deleteFolder`, `restoreItem`, `purgeItem`, `trashItem`, `ConflictError`, and `ConfirmDialog` and `Dialog` from `@pm/ui`.

**Behaviour** (spec 6.2: «Боковая панель», «Список записей», «Карточка записи»):

- **Sidebar:**
  - Section heading `Папки` and a button `Новая папка`. It opens a `Dialog` titled `Новая папка` with a field `Название папки` (required) and a button `Создать`.
  - Each live folder (`deletedAt === null`, sorted by name) is a link to `/vault/folder/:id`, next to an icon button `Действия с папкой <имя>` that opens a menu with `Переименовать` and `Удалить`.
  - Rename: a `Dialog` titled `Переименовать папку` with a field `Название папки` and a button `Сохранить`. On `ConflictError`, accept the server version (`resolveConflict(error, "theirs")`) and show `Папку переименовали на другом устройстве`.
  - Delete: `ConfirmDialog` with title `Удалить папку «<имя>»?`, text `Записи из папки переместятся в «Без папки».`, and a button `Удалить`.
  - A folder whose name could not be decrypted (`name: null`) is shown as `Папка без имени`.
- **Trash** (`/vault/trash`):
  - In the item card: buttons `Восстановить` and `Удалить навсегда`. The latter opens a `ConfirmDialog` with title `Удалить запись навсегда?`, text `Это действие нельзя отменить.`, and a button `Удалить`.
  - Empty state: `Корзина пуста`.
  - In views other than the trash, the card button `В корзину` moves the item to the trash and closes the card.
- **Corrupt item.** The card shows the heading `Запись повреждена` and the text `Не удалось расшифровать запись <id>`. The only action is `Удалить навсегда` for a corrupt item in the trash, or `В корзину` for one outside it.
- **Offline.** When `online: false`, every change button is disabled: create, edit, delete and the folder actions.

- [ ] **Step 1: Написать E2E-тесты**

`apps/web/e2e/folders-trash.spec.ts`:
```ts
import { registerUser } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin, itemLink } from "./vault-helpers";

test("trash: delete, restore and delete forever", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Старый", password: "x1" });
  await page.getByRole("button", { name: "В корзину" }).click();
  await expect(itemLink(page, "Старый")).toHaveCount(0);

  await page.getByRole("link", { name: "Корзина" }).click();
  await itemLink(page, "Старый").click();
  await page.getByRole("button", { name: "Восстановить" }).click();
  await page.getByRole("link", { name: "Все записи" }).click();
  await expect(itemLink(page, "Старый")).toHaveCount(1);

  await itemLink(page, "Старый").click();
  await page.getByRole("button", { name: "В корзину" }).click();
  await page.getByRole("link", { name: "Корзина" }).click();
  await itemLink(page, "Старый").click();
  await page.getByRole("button", { name: "Удалить навсегда" }).click();
  const dialog = page.getByRole("dialog", { name: "Удалить запись навсегда?" });
  await dialog.getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByText("Корзина пуста")).toBeVisible();
});

test("folders: create, file an item, rename, and delete moves items out", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("button", { name: "Новая папка" }).click();
  await page.getByLabel("Название папки").fill("Работа");
  await page.getByRole("button", { name: "Создать" }).click();
  const nav = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(nav.getByRole("link", { name: "Работа" })).toBeVisible();

  await createLogin(page, { name: "VPN", password: "vpn-pass", folder: "Работа" });
  await createLogin(page, { name: "Личное", password: "own-pass" });
  await nav.getByRole("link", { name: "Работа" }).click();
  await expect(page.getByRole("list", { name: "Записи" }).getByRole("link")).toHaveCount(1);
  await expect(itemLink(page, "VPN")).toBeVisible();

  await page.getByRole("button", { name: "Действия с папкой Работа" }).click();
  await page.getByRole("menuitem", { name: "Переименовать" }).click();
  await page.getByLabel("Название папки").fill("Проекты");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(nav.getByRole("link", { name: "Проекты" })).toBeVisible();

  await page.getByRole("button", { name: "Действия с папкой Проекты" }).click();
  await page.getByRole("menuitem", { name: "Удалить" }).click();
  await page.getByRole("dialog", { name: "Удалить папку «Проекты»?" }).getByRole("button", { name: "Удалить" }).click();
  await expect(nav.getByRole("link", { name: "Проекты" })).toHaveCount(0);
  await page.getByRole("link", { name: "Все записи" }).click();
  await itemLink(page, "VPN").click();
  await page.getByRole("button", { name: "Редактировать" }).click();
  await expect(page.getByLabel("Папка")).toHaveValue("");
});

test("favourites view shows only starred items", async ({ page }) => {
  await registerUser(page);
  await createLogin(page, { name: "Обычная", password: "a" });
  await createLogin(page, { name: "Любимая", password: "b" });
  await page.getByRole("button", { name: "Редактировать" }).click();
  await page.getByRole("checkbox", { name: "Избранное" }).check();
  await page.getByRole("button", { name: "Сохранить" }).click();
  await page.getByRole("link", { name: "Избранное" }).click();
  await expect(page.getByRole("list", { name: "Записи" }).getByRole("link")).toHaveCount(1);
  await expect(itemLink(page, "Любимая")).toBeVisible();
});
```
В `SelectField` у варианта `Без папки` значение `""`. Отсюда проверка `toHaveValue("")`.

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/web test:e2e -- folders-trash.spec.ts`
Expected: FAIL. Кнопок «Новая папка» и «Восстановить» ещё нет.

- [ ] **Step 3: Реализовать**

Run: `pnpm --filter @pm/web test:e2e -- folders-trash.spec.ts vault.spec.ts`
Expected: PASS, консоль чистая.

- [ ] **Step 4: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/web
git commit -m "feat(web): folders, favourites, trash with restore and permanent delete, corrupt items"
```

---
### Task 7: аудит

**Files:**
- Create: `apps/web/src/features/audit/AuditPage.tsx`
- Modify: `apps/web/src/app/router.tsx`, `apps/web/src/i18n/ru.ts`
- Test: `apps/web/e2e/audit.spec.ts`

**Interfaces:**
- Consumes: `auditVault`, `hibpCount` (`@pm/vault`), `useVault()`.

**Behaviour** (spec 6.2, «Аудит»):
- **Page.** Heading `Аудит`. Below it, three sections `<section aria-labelledby>` with headings `Слабые пароли`, `Повторяющиеся пароли` and `Старые пароли`. Each heading shows the count in parentheses, e.g. `Слабые пароли (2)`.
- **Section contents.** Each section lists links to the items (`/vault?item=<id>`), with the item name as the link text. An empty category shows `Проблем не найдено`.
- **When the audit runs.** `auditVault` is computed on mount and again whenever `items` changes. Input: live items with `status: "ok"` mapped to `{ id, deletedAt, createdAt, payload }`. While it runs, show a `Spinner` and the text `Проверяем пароли…`.
- **Leak check.**
  - Button `Проверить утечки` runs `hibpCount` for each unique password of the live logins, one request at a time.
  - Progress: `Проверено {done} из {total}`.
  - Result: a fourth section `Найдены в утечках` with links. A network error shows `Не удалось проверить: сервис недоступен`.
  - Results live only in component memory.

- [ ] **Step 1: Написать E2E-тест**

`apps/web/e2e/audit.spec.ts`:
```ts
import { registerUser } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin } from "./vault-helpers";

test("audit lists weak, reused and leaked passwords", async ({ page, context }) => {
  // SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
  await context.route("https://api.pwnedpasswords.com/range/5BAA6", (route) =>
    route.fulfill({ status: 200, body: "1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n" }),
  );
  await registerUser(page);
  await createLogin(page, { name: "Форум", password: "password" });
  await createLogin(page, { name: "Магазин", password: "password" });
  await createLogin(page, { name: "Сейф", password: "kX9#vL2$qW8!mN4@Zq7" });
  await page.getByRole("link", { name: "Аудит" }).click();

  const weak = page.getByRole("region", { name: /Слабые пароли/ });
  await expect(weak.getByRole("heading")).toHaveText("Слабые пароли (2)");
  await expect(weak.getByRole("link", { name: "Форум" })).toBeVisible();
  await expect(weak.getByRole("link", { name: "Магазин" })).toBeVisible();
  const reused = page.getByRole("region", { name: /Повторяющиеся пароли/ });
  await expect(reused.getByRole("heading")).toHaveText("Повторяющиеся пароли (2)");
  await expect(page.getByRole("region", { name: /Старые пароли/ })).toContainText("Проблем не найдено");

  await page.getByRole("button", { name: "Проверить утечки" }).click();
  const leaked = page.getByRole("region", { name: /Найдены в утечках/ });
  await expect(leaked.getByRole("link", { name: "Форум" })).toBeVisible();
  await expect(leaked.getByRole("link", { name: "Сейф" })).toHaveCount(0);

  await weak.getByRole("link", { name: "Форум" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Форум" })).toBeVisible();
});
```

- [ ] **Step 2: Убедиться, что тест падает**

Run: `pnpm --filter @pm/web test:e2e -- audit.spec.ts`
Expected: FAIL. Вместо страницы аудита стоит заглушка.

- [ ] **Step 3: Реализовать**

Run: `pnpm --filter @pm/web test:e2e -- audit.spec.ts`
Expected: PASS.

- [ ] **Step 4: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/web
git commit -m "feat(web): password audit with on-demand leak check"
```

---

### Task 8: настройки и повторная аутентификация

**Files:**
- Create: `apps/web/src/features/settings/{SettingsLayout,AccountSettings,SecuritySettings,DevicesSettings,EventsSettings,ReauthDialog}.tsx`, `apps/web/src/features/settings/reauth.tsx`
- Modify: `apps/web/src/app/router.tsx`, `apps/web/src/i18n/ru.ts`
- Test: `apps/web/e2e/settings.spec.ts`

**Interfaces:**
- Consumes:
  - `VaultStore.updateSettings`, `changePassword`, `deleteAccount`, `reauth`, `reauthTwoFactor`;
  - from `store.api`: `totpSetup`, `totpConfirm`, `totpDisable`, `webauthnOptions`, `webauthnVerify`, `webauthnDelete`, `regenerateRecoveryCodes`, `sessions`, `revokeSession`, `events`;
  - `useAccount()` (Task 4), `TwoFactorForm` and `StrengthMeter` (Task 4);
  - from `@simplewebauthn/browser`: `startRegistration`;
  - `qrcode` (`toString(uri, { type: "svg" })`, shown as `<img src="data:image/svg+xml;utf8,...">`; `img-src` allows `data:`).
- Produces:
  - `ReauthProvider` (in `AppShell`) and `useReauth(): <T>(action: () => Promise<T>) => Promise<T>`. It runs the action; on `reauth_required` it opens `ReauthDialog`, and after a successful re-authentication it runs the action again. If the user cancels, it rejects with `ReauthCancelledError`, which callers ignore silently.
  - `ReauthDialog`:
    - `Dialog` titled `Подтвердите личность`;
    - first step: `Мастер-пароль` + `Подтвердить` → `store.reauth(password)`;
    - if the answer is `two_factor_required`, the second step is `TwoFactorForm` → `store.reauthTwoFactor`.

**Behaviour** (spec 6.2: «Настройки», and 6.3):
- **Layout.** `/settings` has a sub-menu of links `Аккаунт`, `Безопасность`, `Устройства`, `Журнал` (`/settings/account|security|devices|events`). `/settings` redirects to `account`.
- **Аккаунт:**
  - Email, read-only.
  - `Тайм-аут блокировки (мин)` (1–1440), `Сопоставление URL по умолчанию` (`Домен` / `Хост`) and `Сохранить настройки`, which shows the toast `Настройки сохранены`.
  - Password change: `Новый мастер-пароль`, `Повторите новый мастер-пароль`, `StrengthMeter`, and `Сменить мастер-пароль`. The same rules as at registration apply. The action goes through `useReauth`; on success, toast `Мастер-пароль изменён`.
  - Account deletion: field `Введите email для подтверждения` and button `Удалить аккаунт`. The button is active only when the email matches exactly. Then `ConfirmDialog` (`Удалить аккаунт навсегда?` / `Удалить`), then `useReauth(store.deleteAccount)`, then `/login`.
- **Безопасность:**
  - **Section `Приложение-аутентификатор`:**
    - When off: button `Подключить` → `useReauth(api.totpSetup)`. It shows the QR code (`alt="QR-код для приложения-аутентификатора"`), the secret as text `data-testid="totp-secret"` labelled `Секретный ключ`, field `Код из приложения` and button `Подтвердить` → `api.totpConfirm(code)`.
    - When on: text `Подключено` and button `Отключить` (`useReauth(api.totpDisable)`).
  - **Section `Ключи безопасности`:** field `Название ключа` and button `Добавить ключ`. It runs `useReauth(api.webauthnOptions)`, then `startRegistration({ optionsJSON })`, then `api.webauthnVerify(name, response)`. Below is the list of keys with their names and last-use dates, each with a button `Удалить ключ <имя>` (`useReauth`).
  - **Section `Коды восстановления`:** `Осталось кодов: {n}` and button `Перевыпустить коды` (`useReauth(api.regenerateRecoveryCodes)`).
  - **New recovery codes.** Whenever an API answer contains non-empty `recoveryCodes` (TOTP confirmation, first key, regeneration), show the `Dialog` `Коды восстановления`:
    - text `Сохраните коды. Каждый код можно использовать один раз. Больше они не будут показаны.`;
    - list `data-testid="recovery-codes"` (`<ol>`, one `<li>` per code, monospaced);
    - buttons `Скопировать` (copies all codes, one per line; confirmation as text `Скопировано` inside the dialog, since toasts are not allowed in dialogs), `Скачать .txt` (Blob + `URL.createObjectURL`, file `recovery-codes.txt`) and `Готово`.
  - After any change, call `useAccount().reload()`.
- **Устройства.** A list of sessions: device name, type, last-activity date and the mark `Это устройство`. Every other session has a button `Отозвать`, which shows the toast `Сеанс отозван`.
- **Журнал.** The last 100 events from `api.events(100)`. Types are translated:

  | Event type | Text |
  |---|---|
  | `login_success` | Успешный вход |
  | `login_failed` | Неудачная попытка входа |
  | `2fa_failed` | Неверный второй фактор |
  | `password_changed` | Мастер-пароль изменён |
  | `2fa_enabled` | 2FA включена |
  | `2fa_disabled` | 2FA отключена |
  | `recovery_used` | Использован код восстановления |
  | `recovery_regenerated` | Коды восстановления перевыпущены |
  | `session_revoked` | Сеанс отозван |
  | `export` | Экспорт |
  | `import` | Импорт |
  | `account_deleted` | Аккаунт удалён |

  Each event also shows its date, IP and a short user-agent.

- [ ] **Step 1: Написать E2E-тесты**

`apps/web/e2e/settings.spec.ts`:
```ts
import { registerUser, signIn, signOut, unlock } from "./auth-helpers";
import { addVirtualAuthenticator, expect, freshTotp, test, totpCode, totpStep } from "./helpers";

async function openSecurity(page: import("@playwright/test").Page) {
  await page.getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("link", { name: "Безопасность" }).click();
}

test("enables TOTP, signs in with a code and with a recovery code", async ({ page }) => {
  const { email, password } = await registerUser(page);
  await openSecurity(page);
  await page.getByRole("button", { name: "Подключить" }).click();
  await expect(page.getByAltText("QR-код для приложения-аутентификатора")).toBeVisible();
  const secret = (await page.getByTestId("totp-secret").textContent())?.trim() ?? "";
  const enabledAt = totpStep();
  await page.getByLabel("Код из приложения").fill(totpCode(secret));
  await page.getByRole("button", { name: "Подтвердить" }).click();
  const codesDialog = page.getByRole("dialog", { name: "Коды восстановления" });
  await expect(codesDialog).toBeVisible();
  const codes = await codesDialog.getByTestId("recovery-codes").locator("li").allTextContents();
  expect(codes).toHaveLength(10);
  await codesDialog.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Осталось кодов: 10")).toBeVisible();

  await signOut(page);
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/login\/2fa$/);
  await page.getByLabel("Код", { exact: true }).fill(await freshTotp(secret, enabledAt));
  await page.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page).toHaveURL(/\/vault/);

  await signOut(page);
  await signIn(page, email, password);
  await page.getByRole("radio", { name: "Код восстановления" }).check();
  await page.getByLabel("Код", { exact: true }).fill(codes[0]?.trim() ?? "");
  await page.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page).toHaveURL(/\/vault/);
  await openSecurity(page);
  await expect(page.getByText("Осталось кодов: 9")).toBeVisible();
});

test("adds a security key and signs in with it", async ({ page }) => {
  await addVirtualAuthenticator(page);
  const { email, password } = await registerUser(page);
  await openSecurity(page);
  await page.getByLabel("Название ключа").fill("Тестовый ключ");
  await page.getByRole("button", { name: "Добавить ключ" }).click();
  await page.getByRole("dialog", { name: "Коды восстановления" }).getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Тестовый ключ")).toBeVisible();

  await signOut(page);
  await signIn(page, email, password);
  await expect(page).toHaveURL(/\/login\/2fa$/);
  await page.getByRole("radio", { name: "Ключ безопасности" }).check();
  await page.getByRole("button", { name: "Использовать ключ" }).click();
  await expect(page).toHaveURL(/\/vault/);
});

test("locks after the idle timeout", async ({ page }) => {
  await page.clock.install();
  await registerUser(page);
  await page.getByRole("link", { name: "Настройки" }).click();
  await page.getByLabel("Тайм-аут блокировки (мин)").fill("1");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await expect(page.getByText("Настройки сохранены").first()).toBeVisible();
  await page.clock.fastForward("01:05");
  await expect(page).toHaveURL(/\/unlock/);
  await expect(page.getByText("Хранилище заблокировано из-за бездействия")).toBeVisible();
});

test("changes the master password", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("link", { name: "Настройки" }).click();
  const next = "A-Completely-Different-Master-2026";
  await page.getByLabel("Новый мастер-пароль", { exact: true }).fill(next);
  await page.getByLabel("Повторите новый мастер-пароль").fill(next);
  await page.getByRole("button", { name: "Сменить мастер-пароль" }).click();
  await expect(page.getByText("Мастер-пароль изменён").first()).toBeVisible();
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await unlock(page, next);
  await expect(page).toHaveURL(/\/settings/);
});

test("asks for the master password when the server requires re-authentication", async ({ page }) => {
  const { password } = await registerUser(page);
  await openSecurity(page);
  let forced = false;
  await page.route("**/api/v1/2fa/totp/setup", async (route) => {
    if (forced) return route.continue();
    forced = true;
    await route.fulfill({
      status: 403,
      contentType: "application/problem+json",
      body: JSON.stringify({ type: "about:blank", title: "x", status: 403, code: "reauth_required" }),
    });
  });
  await page.getByRole("button", { name: "Подключить" }).click();
  const reauth = page.getByRole("dialog", { name: "Подтвердите личность" });
  await expect(reauth).toBeVisible();
  await reauth.getByLabel("Мастер-пароль").fill(password);
  await reauth.getByRole("button", { name: "Подтвердить" }).click();
  await expect(page.getByTestId("totp-secret")).toBeVisible();
});

test("lists this device among sessions", async ({ page }) => {
  await registerUser(page);
  await page.getByRole("link", { name: "Настройки" }).click();
  await page.getByRole("link", { name: "Устройства" }).click();
  await expect(page.getByText("Это устройство")).toBeVisible();
  await page.getByRole("link", { name: "Журнал" }).click();
  await expect(page.getByText("Успешный вход").first()).toBeVisible();
});
```

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/web test:e2e -- settings.spec.ts`
Expected: FAIL. На странице настроек пока заглушка.

- [ ] **Step 3: Реализовать**

Тест «adds a security key…» ловит важную деталь: `startRegistration` и `startAuthentication` должны вызываться прямо в обработчике клика (пользовательский жест). Origin страницы `http://localhost:4173` совпадает с `webauthnOrigin` тестового сервера.

Run: `pnpm --filter @pm/web test:e2e -- settings.spec.ts`
Expected: PASS. Первый тест ждёт следующий 30-секундный шаг TOTP, поэтому может идти до минуты.

- [ ] **Step 4: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/web
git commit -m "feat(web): account, security (TOTP, keys, recovery codes), devices and events settings with re-authentication"
```

---

### Task 9: админка и обязательная 2FA

**Files:**
- Create: `apps/web/src/features/admin/{AdminLayout,AdminUsers,AdminInvites,AdminSettings}.tsx`, `apps/web/src/features/settings/SetupTwoFactorPage.tsx`
- Modify: `apps/web/src/app/router.tsx`, `apps/web/src/features/auth/{LoginPage,UnlockPage,RegisterPage}.tsx`, `apps/web/src/i18n/ru.ts`
- Test: `apps/web/e2e/admin.spec.ts`

**Interfaces:**
- Consumes:
  - from `store.api`: `listUsers`, `disableUser`, `enableUser`, `deleteUser`, `listInvites`, `createInvite`, `deleteInvite`, `getInstanceSettings`, `updateInstanceSettings`, `account`, `totpSetup`, `totpConfirm`;
  - from `store.auth`: `reauth(email, password)` (`AuthService`);
  - `store.unlock`, `useReauth`, `ConfirmDialog`.

**Behaviour** (spec 6.2, «Админка»; base spec 5.5):
- **Layout.** `/admin` has a sub-menu of links `Пользователи`, `Инвайты`, `Настройки инстанса` (`/admin/users|invites|settings`). `/admin` redirects to `users`.
- **Пользователи.** A table `<table aria-label="Пользователи">` with columns Email, Роль (`Пользователь` / `Администратор`), 2FA (`Да` / `Нет`), Активность and Статус (`Активен` / `Отключён`).
  - Row actions: `Отключить` or `Включить`, and `Удалить`. `Отключить` and `Удалить` go through `ConfirmDialog` (`Отключить пользователя <email>?` / `Отключить`; `Удалить пользователя <email>?` / `Удалить`) and `useReauth`.
  - The admin's own row has no actions.
  - A 409 answer (last admin) shows `Нельзя оставить систему без администратора`.
- **Инвайты.**
  - Form: `Email (необязательно)`, `Роль` (`Пользователь` / `Администратор`), `Срок (часов)` (1–720, default 168) and `Создать инвайт`. An admin-role invite goes through `useReauth`.
  - After creation, show the read-only field `Ссылка-приглашение` with the value `${location.origin}/register?invite=${token}`, a `Копировать` button, and the text `Ссылка показывается один раз`.
  - Below it, a list of invites showing email, role, expiry and status (`Использован` / `Активен`). Unused invites have a `Удалить` button.
- **Настройки инстанса.** `Switch` labelled `Требовать 2FA` (`useReauth(updateInstanceSettings)`).
- **`/setup-2fa`** (guard `RequireLocked`, i.e. a token without keys):
  - Heading `Настройка двухфакторной аутентификации`, then the text `Администратор требует второй фактор. Подключите приложение-аутентификатор.`
  - On mount, load the email with `api.account()`.
  - Button `Подключить` → `api.totpSetup()`. On `reauth_required`, ask for `Мастер-пароль` in the same form and call `store.auth.reauth(email, password)`. The reauth window here is opened without 2FA, because the user has none yet.
  - Then show the QR code, `data-testid="totp-secret"`, field `Код из приложения` and `Подтвердить`, followed by the `Коды восстановления` dialog as in Task 8.
  - After `Готово`: field `Мастер-пароль` and button `Открыть хранилище` → `store.unlock(password)`.
- **Login, unlock and registration.** If `signIn`, `unlock` or the post-registration sign-in fails with `two_factor_setup_required`, go to `/setup-2fa`. After `signIn`, the token is already saved and the state is `locked`, so the guard lets the user in.

- [ ] **Step 1: Написать E2E-тесты**

`apps/web/e2e/admin.spec.ts`:
```ts
import type { Browser, Page } from "@playwright/test";
import { registerUser, signIn } from "./auth-helpers";
import { expect, guardContext, PASSWORD, test, totpCode, uniqueEmail } from "./helpers";

async function newGuardedPage(browser: Browser): Promise<{ page: Page; errors: string[] }> {
  const context = await browser.newContext();
  const errors = await guardContext(context);
  return { page: await context.newPage(), errors };
}

async function registerFromLink(page: Page, link: string, email: string): Promise<void> {
  await page.goto(link);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Мастер-пароль", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Повторите мастер-пароль").fill(PASSWORD);
  await page.getByRole("checkbox", { name: "Я понимаю, что мастер-пароль нельзя восстановить" }).check();
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByRole("button", { name: "Продолжить" }).click();
}

async function createInviteLink(admin: Page): Promise<string> {
  await admin.getByRole("link", { name: "Админка" }).click();
  await admin.getByRole("link", { name: "Инвайты" }).click();
  await admin.getByRole("button", { name: "Создать инвайт" }).click();
  return admin.getByLabel("Ссылка-приглашение").inputValue();
}

test("admin invites a user and disables them", async ({ page: admin, browser }) => {
  await registerUser(admin, { role: "admin" });
  const link = await createInviteLink(admin);
  expect(link).toMatch(/^http:\/\/localhost:4173\/register\?invite=/);

  const user = await newGuardedPage(browser);
  const email = uniqueEmail("invited");
  await registerFromLink(user.page, link, email);
  await expect(user.page).toHaveURL(/\/vault/);

  await admin.getByRole("link", { name: "Пользователи" }).click();
  const row = admin.getByRole("row", { name: new RegExp(email) });
  await row.getByRole("button", { name: "Отключить" }).click();
  await admin.getByRole("dialog", { name: `Отключить пользователя ${email}?` }).getByRole("button", { name: "Отключить" }).click();
  await expect(row).toContainText("Отключён");

  await user.page.reload();
  await expect(user.page).toHaveURL(/\/(login|unlock)/);
  await signIn(user.page, email, PASSWORD);
  await expect(user.page.getByRole("alert")).toHaveText("Аккаунт отключён администратором");
  expect(user.errors).toEqual([]);
});

test("required 2FA sends a new user to set it up before the vault opens", async ({
  page: admin,
  browser,
}) => {
  await registerUser(admin, { role: "admin" });
  // The admin needs a second factor too: the same server gate guards the admin endpoints.
  await admin.getByRole("link", { name: "Настройки" }).click();
  await admin.getByRole("link", { name: "Безопасность" }).click();
  await admin.getByRole("button", { name: "Подключить" }).click();
  const adminSecret = (await admin.getByTestId("totp-secret").textContent())?.trim() ?? "";
  await admin.getByLabel("Код из приложения").fill(totpCode(adminSecret));
  await admin.getByRole("button", { name: "Подтвердить" }).click();
  await admin.getByRole("dialog", { name: "Коды восстановления" }).getByRole("button", { name: "Готово" }).click();

  const link = await createInviteLink(admin);
  await admin.getByRole("link", { name: "Настройки инстанса" }).click();
  const required = admin.getByRole("switch", { name: "Требовать 2FA" });
  await required.click();
  await expect(required).toBeChecked();

  try {
    const user = await newGuardedPage(browser);
    await registerFromLink(user.page, link, uniqueEmail("forced"));
    await expect(user.page).toHaveURL(/\/setup-2fa$/);
    await user.page.getByRole("button", { name: "Подключить" }).click();
    const secret = (await user.page.getByTestId("totp-secret").textContent())?.trim() ?? "";
    await user.page.getByLabel("Код из приложения").fill(totpCode(secret));
    await user.page.getByRole("button", { name: "Подтвердить" }).click();
    await user.page.getByRole("dialog", { name: "Коды восстановления" }).getByRole("button", { name: "Готово" }).click();
    await user.page.getByLabel("Мастер-пароль").fill(PASSWORD);
    await user.page.getByRole("button", { name: "Открыть хранилище" }).click();
    await expect(user.page).toHaveURL(/\/vault/);
    expect(user.errors).toEqual([]);
  } finally {
    // the instance setting is shared by every later test
    await required.click();
    await expect(required).not.toBeChecked();
  }
});
```

Порядок файлов в Playwright алфавитный, а настройка инстанса общая для всех тестов. Поэтому тест восстанавливает её в `finally`.

- [ ] **Step 2: Убедиться, что тесты падают**

Run: `pnpm --filter @pm/web test:e2e -- admin.spec.ts`
Expected: FAIL. Админка пока заглушка, `/setup-2fa` не существует.

- [ ] **Step 3: Реализовать**

Run: `pnpm --filter @pm/web test:e2e -- admin.spec.ts`
Expected: PASS.

- [ ] **Step 4: Проверки и commit**

```bash
pnpm format && pnpm lint && pnpm typecheck
git add apps/web
git commit -m "feat(web): admin users, invites and instance settings; forced 2FA setup page"
```

---

### Task 10: проверка утечек, CI, README

**Files:**
- Test: `apps/web/e2e/no-leaks.spec.ts`
- Modify: `.github/workflows/ci.yml`, `README.md`

- [ ] **Step 1: Написать E2E-тест**

`apps/web/e2e/no-leaks.spec.ts`:
```ts
import { registerUser, unlock } from "./auth-helpers";
import { expect, test } from "./helpers";
import { createLogin } from "./vault-helpers";

test("nothing secret is stored in the browser", async ({ page }) => {
  const { password } = await registerUser(page);
  const secret = "leak-check-secret-9f3a";
  await createLogin(page, { name: "Проверка утечки", password: secret });
  await page.getByRole("button", { name: "Заблокировать" }).click();
  await unlock(page, password);
  await expect(page).toHaveURL(/\/vault/);

  const storage = await page.evaluate(async () => ({
    local: Object.entries(localStorage),
    session: sessionStorage.length,
    databases: (await indexedDB.databases()).length,
  }));
  const allowed = ["pm.session", "pm.theme", "pm.lastEmail", "pm.rememberEmail"];
  for (const [key, value] of storage.local) {
    expect(allowed).toContain(key);
    expect(value).not.toContain(secret);
    expect(value).not.toContain(password);
  }
  expect(storage.session).toBe(0);
  expect(storage.databases).toBe(0);
});
```

Run: `pnpm --filter @pm/web test:e2e -- no-leaks.spec.ts`
Expected: PASS. Если тест падает, найдите и устраните причину: в браузере сохраняется что-то лишнее.

- [ ] **Step 2: CI**

В `.github/workflows/ci.yml` после `pnpm install --frozen-lockfile` добавить шаг `- run: pnpm exec playwright install --with-deps chromium`. После шага `pnpm test` добавить шаг `- run: pnpm test:e2e`. Отчёт Playwright сохраняется только при падении:
```yaml
      - uses: actions/upload-artifact@v4
        if: failure()
        with:
          name: playwright-report
          path: apps/web/playwright-report
          retention-days: 7
```

- [ ] **Step 3: README**

В раздел «Структура» добавить строки для `packages/shared/client` (логика клиента), `packages/shared/ui` (UI-кит) и `apps/web` (веб-хранилище).

В раздел «Разработка» добавить:
````markdown
Веб-хранилище (после запуска сервера на :8080, в его `.env` — `WEBAUTHN_ORIGIN=http://localhost:5173`):

```bash
pnpm --filter @pm/web dev          # http://localhost:5173, /api проксируется на :8080
```

Проверки интерфейса:

```bash
pnpm exec playwright install chromium   # один раз
pnpm test:e2e                            # Playwright: поднимает PostgreSQL и API сам, нужен Docker
```

CSP включена на собранной версии (`vite preview` и далее в production); dev-сервер Vite её не выставляет.
````

- [ ] **Step 4: Полная проверка и commit**

Run: `pnpm format && pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e`
Expected: всё зелёное: модульные тесты всех пакетов, браузерные тесты `@pm/ui` и `@pm/crypto`, все E2E-спецификации.

```bash
git add apps/web .github/workflows/ci.yml README.md
git commit -m "test(web): no secrets in browser storage; ci: Playwright E2E; docs: web development"
```
