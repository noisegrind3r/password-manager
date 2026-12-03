# Password Manager

Self-hosted zero-knowledge менеджер паролей. Архитектура описана в
`docs/superpowers/specs/2026-11-27-password-manager-design.md`.

## Возможности

- Импорт из LastPass (CSV), зашифрованный экспорт `pm-export` и открытый экспорт CSV/JSON — раздел «Импорт и экспорт» веб-хранилища

## Структура

| Путь | Что это |
|---|---|
| `packages/shared/api` | Zod-схемы и типы протокола (общие для сервера и клиентов) |
| `packages/shared/crypto` | Клиентская криптография: Argon2id, XChaCha20-Poly1305, ключи аккаунта |
| `packages/shared/vault` | Модель записей хранилища и их шифрование |
| `packages/shared/client` | Логика клиента: API-клиент, сессия, хранилище |
| `packages/shared/ui` | UI-кит (React-компоненты) |
| `apps/web` | Веб-хранилище (React + Vite) |
| `apps/extension` | Расширение Chrome (Manifest V3): заполнение форм, список и генератор в полях страницы, сохранение паролей, копирование |
| `apps/server` | REST API (Fastify + PostgreSQL) |
| `deploy/` | Боевой Docker Compose (Caddy, сервер, PostgreSQL, бэкапы), скрипты init/update/restore; compose для разработки |

## Деплой

- [Установка на VPS](docs/operations/install.md)
- [Восстановление из бэкапа](docs/operations/restore.md)
- [Обновление](docs/operations/update.md)

`pnpm test:deploy` прогоняет полный цикл развёртывания, бэкапа и восстановления; нужен Docker, порт 18443.

## Разработка

Требования: Node 24, pnpm 12 (`corepack enable`), Docker.

```bash
pnpm install
docker compose -f deploy/docker-compose.dev.yml up -d
cd apps/server
pnpm cli init          # создаёт .env с новыми серверными секретами
pnpm cli migrate       # применяет миграции
pnpm cli create-admin  # печатает инвайт для первого администратора
pnpm dev               # http://127.0.0.1:8080/api/v1/health
```

Если порт 5432 уже занят, измените опубликованный порт в `deploy/docker-compose.dev.yml` и
`DATABASE_URL` в `apps/server/.env` так, чтобы они совпадали.

Веб-хранилище (после запуска сервера на :8080, в его `.env` — `WEBAUTHN_ORIGIN=http://localhost:5173`):

```bash
pnpm --filter @pm/web dev          # http://localhost:5173, /api проксируется на :8080
```

Проверки интерфейса:

```bash
pnpm --filter @pm/web exec playwright install chromium # один раз
pnpm test:e2e                            # Playwright: поднимает PostgreSQL и API сам, нужен Docker
```

E2E использует порты 18787 (API), 18788 (управляющий канал) и 4173 (веб); Docker нужен для PostgreSQL.
CSP включена на собранной версии (`vite preview` и далее в production); dev-сервер Vite её не выставляет.

## Расширение Chrome

```bash
pnpm --filter @pm/extension build   # собирает apps/extension/dist
```

1. Откройте `chrome://extensions`, включите «Режим разработчика» и нажмите «Загрузить распакованное».
2. Выберите папку `apps/extension/dist`.
3. На странице настроек расширения укажите адрес сервера (`https://...`, для разработки допустим `http://localhost`).
4. Войдите через всплывающее окно расширения. Горячая клавиша `Ctrl+Shift+L` (на Mac — `MacCtrl+Shift+L`) заполняет форму входа на текущей странице.

На страницах расширение ставит иконку в поля логина, пароля, нового пароля и кода: клик по иконке (или по пустому полю) открывает список записей этого сайта, генератор для нового пароля или текущие TOTP-коды. После отправки формы входа, регистрации или смены пароля появляется плашка «Сохранить / Обновить пароль?». Сгенерированный пароль сразу записывается на сервер черновиком «Сгенерированный пароль · <сайт>», чтобы не потеряться, если плашка не появится; ненужные черновики удаляются в веб-хранилище. Страницы `chrome://`, Chrome Web Store и другие служебные страницы браузера не поддерживаются.

E2E расширения (`pnpm --filter @pm/extension test:e2e`, входит в `pnpm test:e2e`) собирает расширение сам и использует порты 18787–18790;
запускать его одновременно с E2E веб-хранилища нельзя — общие порты 18787 и 18788.

Публикация в Chrome Web Store (unlisted) выполняется вручную: заархивируйте `apps/extension/dist` в zip и загрузите его в панели разработчика.

Проверки (из корня):

```bash
pnpm test        # серверные тесты поднимают PostgreSQL через Testcontainers (нужен Docker)
pnpm typecheck
pnpm lint
pnpm format      # автоисправление форматирования и импортов
```

Про `.env`, `TOTP_ENCRYPTION_KEY` и восстановление из бэкапа см. [docs/operations/restore.md](docs/operations/restore.md).
