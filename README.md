# Password Manager

Self-hosted zero-knowledge менеджер паролей. Архитектура описана в
`docs/superpowers/specs/2026-11-27-password-manager-design.md`.

## Структура

| Путь | Что это |
|---|---|
| `packages/shared/api` | Zod-схемы и типы протокола (общие для сервера и клиентов) |
| `packages/shared/crypto` | Клиентская криптография: Argon2id, XChaCha20-Poly1305, ключи аккаунта |
| `packages/shared/vault` | Модель записей хранилища и их шифрование |
| `apps/server` | REST API (Fastify + PostgreSQL) |
| `deploy/` | Docker Compose для разработки |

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

Проверки (из корня):

```bash
pnpm test        # серверные тесты поднимают PostgreSQL через Testcontainers (нужен Docker)
pnpm typecheck
pnpm lint
pnpm format      # автоисправление форматирования и импортов
```

`.env` содержит `SERVER_SECRET` и `TOTP_ENCRYPTION_KEY`. Без второго после восстановления
из бэкапа пользователи потеряют TOTP, поэтому храните `.env` вместе с бэкапами.
