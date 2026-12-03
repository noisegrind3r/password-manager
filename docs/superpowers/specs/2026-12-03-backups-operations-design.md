# Этап 5: бэкапы и эксплуатация

Дополняет базовую спецификацию `2026-11-27-password-manager-design.md` (разделы 2, 3.1, 10.3, 12, 13, 14). Там, где этот документ точнее, действует он.

## 1. Цели и рамки

**Назначение.** Развернуть инстанс на VPS с публичным доменом одной командой, получать ежедневные зашифрованные бэкапы вне сервера, знать, что они восстанавливаются, и уметь восстановить инстанс по инструкции, в том числе на новой машине.

**Входит:**
- боевой `deploy/docker-compose.yml`: `caddy`, `server`, `postgres`, `backup`;
- образы: сервер (бандл esbuild на `node:24-alpine`), Caddy со статикой веба, backup (Alpine с `pg_dump`, `age`, `rclone`, `supercronic`);
- скрипты `deploy/init.sh`, `deploy/update.sh`, `deploy/restore.sh` и скрипты контейнера backup;
- еженедельная проверка восстановления и `BACKUP_PING_URL`;
- задача CI `deploy`: полный цикл развёртывания, бэкапа и восстановления с расшифровкой реальной записи;
- документация `docs/operations/` и раздел «Деплой» в README;
- хвосты прошлых этапов (раздел 7).

**Не входит:**
- домашний сервер или LAN без публичного домена, собственные сертификаты (Caddy получает сертификат Let's Encrypt для `PM_DOMAIN`);
- публикация образов в реестр: образы собираются на самом VPS из git;
- мониторинг сервера, кроме ping бэкапа; ротация логов Docker сверх `json-file` с лимитом;
- расшифровка загруженного архива на сервере (приватного ключа `age` там нет, см. 4.2);
- остальные хвосты 2b и 3 (UX веба, импорт): они остаются в памяти проекта.

**Критерии успеха:**
- на чистом VPS с Docker инструкция `install.md` приводит к работающему `https://PM_DOMAIN` с вебом, API и инвайтом администратора;
- каждую ночь в хранилище rclone появляется архив, расшифровать который можно только офлайн-ключом; старые архивы ротируются 7/4/6;
- любая ошибка бэкапа или проверки доходит до `BACKUP_PING_URL`; отсутствие успешного ping тоже заметно (это делает сам сервис мониторинга);
- CI доказывает: запись, созданная клиентом через Caddy, после уничтожения БД и восстановления из архива расшифровывается тем же аккаунтом;
- `update.sh` не запускает миграции без свежего бэкапа;
- ни один контейнер не работает от root (кроме стандартного entrypoint postgres), PostgreSQL недоступен снаружи.

## 2. Топология

```
            80, 443/tcp, 443/udp
                    │
            ┌───────▼───────┐   сеть edge
            │ caddy         │
            └───────┬───────┘
  ──────────────────┼────────────────── сеть internal (internal: true)
            ┌───────▼───────┐      ┌──────────────┐      ┌──────────────┐
            │ server :8080  │─────►│ postgres     │◄─────│ backup       │
            └───────────────┘      └──────────────┘      └──────┬───────┘
                                                                │ сеть egress
                                                         rclone, ping
```

| Сервис | Образ | Сети | Тома |
|---|---|---|---|
| `caddy` | `deploy/caddy/Dockerfile` | `edge`, `internal` | `caddy-data` (`/data`: сертификаты, ACME), `caddy-config` |
| `server` | `deploy/server/Dockerfile` | `internal` | — |
| `postgres` | `postgres:17-alpine` | `internal` | `pgdata` |
| `backup` | `deploy/backup/Dockerfile` | `internal`, `egress` | `deploy/.env` только для чтения в `/config/.env` |

- Сеть `internal` объявлена `internal: true`: у `server` и `postgres` нет выхода наружу. `postgres` не публикует портов.
- `egress` — обычная bridge-сеть без опубликованных портов, только для исходящих соединений `backup`.
- Ни один сервис, кроме `caddy`, не публикует порты.

### 2.1 Усиление контейнеров

Для `caddy`, `server` и `backup`:
- `user:` с непривилегированным UID (у Caddy — пользователь образа с `cap_add: [NET_BIND_SERVICE]`);
- `read_only: true`, `tmpfs: /tmp`;
- `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`;
- `restart: unless-stopped`, логи `json-file` с `max-size: 10m`, `max-file: 3`.

`postgres` использует стандартный entrypoint образа (он сам понижает привилегии до пользователя `postgres`), без `read_only`.

Healthcheck: `postgres` — `pg_isready`, `server` — запрос к `/api/v1/health` из самого контейнера (`node -e`, без curl в образе). `server` стартует после healthy `postgres`, `caddy` — после healthy `server`.

### 2.2 Конфигурация

Один файл `deploy/.env` (в `.gitignore`, права `600`), шаблон `deploy/.env.example`:

| Переменная | Назначение | По умолчанию |
|---|---|---|
| `PM_DOMAIN` | домен инстанса | — (обязательна) |
| `ACME_EMAIL` | email для Let's Encrypt | — (обязательна, см. R6) |
| `POSTGRES_PASSWORD` | пароль роли `pm` | генерирует `init.sh` |
| `SERVER_SECRET`, `TOTP_ENCRYPTION_KEY` | секреты сервера (32 B, base64) | генерирует `init.sh` |
| `AGE_RECIPIENT` | публичный ключ `age` для бэкапов | — (обязательна для backup) |
| `BACKUP_REMOTE` | цель rclone, например `b2:pm-backups` или `/backups` | — (обязательна для backup) |
| `RCLONE_CONFIG_*` | настройки remote через env, без файла конфигурации | — |
| `BACKUP_SCHEDULE` | cron-выражение (UTC) | `0 3 * * *` |
| `BACKUP_KEEP_DAILY`, `_WEEKLY`, `_MONTHLY` | глубина ротации | `7`, `4`, `6` |
| `BACKUP_PING_URL` | URL проверки в стиле healthchecks.io | пусто (не отправлять) |
| `BACKUP_TMPFS_SIZE` | размер рабочего tmpfs backup | `1g` |

Compose выводит из них остальное: `DATABASE_URL=postgres://pm:${POSTGRES_PASSWORD}@postgres:5432/pm`, `WEBAUTHN_RP_ID=${PM_DOMAIN}`, `WEBAUTHN_ORIGIN=https://${PM_DOMAIN}`, `HOST=0.0.0.0`, `TRUST_PROXY=true`.

`server` и `backup` получают только нужные им переменные (через `environment:`, а не `env_file:` целиком): серверу не нужны настройки rclone, backup не нужны секреты сервера (они попадают в архив только как содержимое файла `.env`).

## 3. Образы

### 3.1 server

Многоступенчатый `deploy/server/Dockerfile`, контекст — корень репозитория:
1. `node:24-alpine` + `corepack`: `pnpm install --frozen-lockfile --filter @pm/server...`, затем `pnpm --filter @pm/server build`.
2. Рантайм `node:24-alpine`: только `dist/main.js`, `dist/cli.js`, `drizzle/`, `USER node`. Без `node_modules`: esbuild собирает все зависимости в бандлы (`libsodium-wrappers-sumo` — WASM в JS, `postgres` — чистый JS).

Изменения в `apps/server`:
- скрипт `build`: esbuild 0.28.2 (та же версия уже в lockfile через `tsx`; добавляется явной devDependency), `--bundle --platform=node --format=esm --target=node24`, точки входа `src/main.ts` и `src/cli.ts`, баннер с `createRequire` для CommonJS-зависимостей;
- `runMigrations(db, folder)` принимает папку миграций. `cli.ts` передаёт `fileURLToPath(new URL("../drizzle", import.meta.url))`: и `src/cli.ts` (под `tsx`), и `dist/cli.js` (в образе) лежат на один уровень ниже корня пакета, рядом с `drizzle/`, поэтому правило одно. Тесты сервера передают папку явно;
- `cli init` в контейнере не используется: секреты генерирует `deploy/init.sh`.

Команды: `CMD ["node", "dist/main.js"]`; `docker compose run --rm server node dist/cli.js migrate|create-admin`. `update.sh` и документация используют именно эту форму.

### 3.2 caddy

Многоступенчатый `deploy/caddy/Dockerfile`, контекст — корень репозитория:
1. `node:24-alpine`: `pnpm install --frozen-lockfile --filter @pm/web...`, `pnpm --filter @pm/web build`.
2. `caddy:2-alpine`: `COPY dist /srv`, `COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile`.

`Caddyfile`:
- глобально: `email {$ACME_EMAIL}` (если пусто — без email), `admin off`;
- сайт `{$PM_DOMAIN}`: `encode zstd gzip`;
- `handle /api/*` → `reverse_proxy server:8080`;
- `handle` для остального: `root * /srv`, `try_files {path} /index.html`, `file_server`;
- `/assets/*` получает `Cache-Control: public, max-age=31536000, immutable`, `index.html` — `no-cache`;
- заголовки на все ответы — ровно §12 базовой спецификации: HSTS, CSP (та же строка, что в `apps/web/vite.config.ts`), `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`, `-Server`.

Строка CSP задана в двух местах (Vite preview и Caddyfile); тест CI сверяет заголовок ответа Caddy с ожидаемой строкой, чтобы они не разошлись незаметно.

### 3.3 backup

`deploy/backup/Dockerfile`: `alpine:3.22` с пакетами `postgresql17-client`, `age`, `rclone`, `supercronic`, `curl`, `tar`, `jq`, `util-linux` (для `flock`); пользователь `backup` (UID 10001). Скрипты в `/usr/local/bin`: `pm-backup` (точка входа), `backup.sh`, `verify.sh`, `restore.sh`, `lib.sh`.

`pm-backup` диспетчеризует подкоманды:

| Подкоманда | Действие |
|---|---|
| `cron` (по умолчанию) | пишет crontab из `BACKUP_SCHEDULE`, запускает `supercronic` |
| `backup` | один бэкап (по воскресеньям UTC — с проверкой) |
| `verify` | дамп и проверка восстановления без загрузки |
| `restore <архив> <identity>` | восстановление (см. 4.3) |
| `restore-env <архив> <identity>` | только `.env` из архива |
| `keygen` | `age-keygen` для тестов и первичной настройки |

Скрипты — POSIX `sh` с `set -eu`, проходят `shellcheck`.

## 4. Бэкап, проверка, восстановление

### 4.1 Бэкап (`backup.sh`)

1. `flock -n /tmp/pm-backup.lock`: второй одновременный запуск сразу завершается ошибкой «already running».
2. Рабочий каталог `mktemp -d` в `/work` (tmpfs размера `BACKUP_TMPFS_SIZE`); `trap` удаляет его при любом выходе. Открытый дамп и копия `.env` никогда не попадают на диск.
3. Счётчики «до»: версия схемы (число строк и `hash` последней строки `drizzle.__drizzle_migrations`) и точное число строк каждой таблицы схемы `public`. Список таблиц берётся из `information_schema.tables` при каждом запуске, так что новые таблицы попадают в сверку без правки скриптов.
4. `pg_dump -Fc` в `db.dump`.
5. Счётчики «после». Если они отличаются от «до», шаги 3–5 повторяются один раз; при повторном расхождении — ошибка «database changed during dump twice».
6. `manifest.json`: `{format: 1, createdAt, schema: {migrations, lastHash}, counts: {...}}`; копия `/config/.env` как `env`.
7. В воскресенье (UTC) или по подкоманде `verify` — проверка (4.2) над `db.dump` до шифрования.
8. `tar -c manifest.json db.dump env | age -r "$AGE_RECIPIENT" > pm-<UTC ГГГГММДДTччммссZ>.tar.age`.
9. `rclone copyto` в `$BACKUP_REMOTE/daily/<имя>.partial`.
10. Проверка загрузки: размер `.partial` на remote (`rclone lsjson`) равен локальному; затем `rclone moveto` в окончательное имя. В воскресенье — дополнительно `rclone copyto` remote→remote в `weekly/`, первого числа месяца — в `monthly/`, с той же проверкой размера.
11. Ротация каждого уровня: `rclone lsf --files-only` с фильтром `pm-*.tar.age`, сортировка по имени, удаление всех, кроме `KEEP` последних. Ротация выполняется только после успешной загрузки и проверки: неудачный бэкап не сдвигает окно.
12. Ping успеха.

### 4.2 Проверка восстановления (`verify.sh`)

1. `CREATE DATABASE pm_verify_<время>`; `trap` выполняет `DROP DATABASE IF EXISTS` при любом выходе.
2. `pg_restore --no-owner --exit-on-error -d pm_verify_<время> db.dump`.
3. Сверка с манифестом: версия схемы и число строк каждой таблицы из списка. Любое расхождение — ошибка с перечнем расхождений.

Проверка подтверждает, что дамп разворачивается и полон. Она не расшифровывает архив: приватный ключ `age` хранится офлайн. Расшифровку проверяют CI (раздел 6) и ручная «учебная тревога» из `restore.md` (раз в квартал: скачать архив, восстановить на локальной машине).

Роль `pm` в образе `postgres` — суперпользователь (её создаёт `POSTGRES_USER`), поэтому `CREATE DATABASE` доступен без отдельной роли.

### 4.3 Восстановление

`deploy/restore.sh [--env-only] <архив> <identity>` запускается на хосте из каталога `deploy/`:
1. Проверяет, что оба файла существуют; монтирует их каталоги только для чтения в одноразовый контейнер `docker compose run --rm backup`.
2. В контейнере: `age -d -i` → распаковка в tmpfs → проверка `manifest.format == 1`.
3. `--env-only`: печатает `env` на stdout, хост-скрипт сохраняет его в `deploy/.env.restored` с правами `600` (см. R2), и завершается. Используется на новом VPS, где ещё нет `.env`: инструкция велит переименовать его в `.env`.
4. Полное восстановление: хост-скрипт останавливает `server` (`docker compose stop server`); в контейнере — `DROP DATABASE pm WITH (FORCE)` и `CREATE DATABASE pm` через базу `postgres`, `pg_restore --no-owner --exit-on-error`, сверка с манифестом как в 4.2.
5. `env` из архива пишется в `deploy/.env.restored`; скрипт печатает `diff` с текущим `.env` по именам переменных (без значений). `.env` не подменяется автоматически.
6. Хост-скрипт запускает `server`. Клиенты с ревизией выше восстановленной получают полный снимок (§7.1 базовой спецификации).

Перед пересозданием БД скрипт спрашивает подтверждение (`type RESTORE to continue`); флаг `--yes` пропускает вопрос (для CI).

### 4.4 Ping

`BACKUP_PING_URL` задан — после каждого запуска `backup` или `verify`:
- успех: `curl -fsS -m 10 --retry 3 "$URL"`;
- ошибка: `curl -fsS -m 10 --retry 3 --data-binary @- "$URL/fail"` с последними 100 строками лога запуска.

Неудачный ping пишется в лог и не меняет код выхода бэкапа. Ошибка ping-а при успешном бэкапе не превращает успех в ошибку.

### 4.5 Ошибки

Любая ошибка шага завершает запуск с ненулевым кодом, сообщением `pm-backup: <шаг>: <причина>` в stdout (его собирает `docker logs`) и ping `/fail`. Недогруженный архив остаётся с суффиксом `.partial`: фильтр ротации `pm-*.tar.age` его не видит, поэтому он никогда не вытесняет успешный архив. Следующий успешный запуск удаляет все `*.partial` в своём уровне.

## 5. Скрипты хоста

Все — POSIX `sh`, запускаются из `deploy/`, проходят `shellcheck`.

- **`init.sh`.** Отказывается, если `.env` существует. Копирует `.env.example`, подставляет `POSTGRES_PASSWORD` (32 B hex), `SERVER_SECRET` и `TOTP_ENCRYPTION_KEY` (32 B base64) из `openssl rand`, ставит права `600`. `PM_DOMAIN`, `AGE_RECIPIENT`, `BACKUP_REMOTE` пользователь дописывает сам; скрипт напоминает об этом и о том, что `.env` нужно хранить вместе с офлайн-ключом.
- **`update.sh`.** `git pull --ff-only` → `docker compose build` → `docker compose run --rm backup backup` → `docker compose run --rm server node dist/cli.js migrate` → `docker compose up -d` → `docker image prune -f`. `set -e`: упавший бэкап останавливает обновление до миграций. Флаг `--skip-backup` не предусмотрен.
- **`restore.sh`** — раздел 4.3.

Первичная установка (`install.md`): Docker, клонирование, `init.sh`, правка `.env`, `docker compose up -d`, `docker compose run --rm server node dist/cli.js migrate`, `… create-admin`, регистрация администратора по инвайту в вебе, проверка бэкапа вручную (`docker compose run --rm backup backup`).

## 6. Проверки в CI

Новая задача `deploy` в `.github/workflows/ci.yml`, параллельно с `check`:
1. `shellcheck` по `deploy/**/*.sh` и скриптам backup.
2. `deploy/test/roundtrip.sh` (bash; локально запускается через Git Bash с Docker Desktop):
   1. отдельный проект compose (`-p pm-roundtrip`) и временный `.env`: `init.sh`, `PM_DOMAIN=localhost`, `AGE_RECIPIENT` из `pm-backup keygen`, `BACKUP_REMOTE=/backups` (том), `BACKUP_KEEP_DAILY=2`, `BACKUP_PING_URL` на мини-сервер ping в сети compose (оверлей `deploy/test/compose.test.yml`, тот же оверлей публикует 443 на `127.0.0.1:18443`);
   2. `build`, `up -d`, ожидание healthy; миграции; корень CA Caddy (`/data/caddy/pki/authorities/local/root.crt`) копируется для `NODE_EXTRA_CA_CERTS`;
   3. проверки Caddy: `/api/v1/health` отвечает 200; `/` отдаёт `index.html` с CSP, равной ожидаемой строке, и HSTS; `/vault/x` отдаёт тот же `index.html`; порт 5432 на хосте закрыт;
   4. `create-admin` → инвайт → `deploy/test/smoke.ts seed` (tsx, `@pm/client` в Node): регистрация по инвайту, создание записи-логина со случайным паролем, данные записи сохраняются во временный файл;
   5. `pm-backup backup` с принудительной проверкой (`PM_BACKUP_FORCE_VERIFY=1`), затем ещё два `backup`: в `/backups/daily` ровно 2 архива; ping-сервер получил 3 успеха;
   6. отрицательная проверка: `backup` с `BACKUP_REMOTE` на несуществующий remote завершается ненулевым кодом, ping-сервер получил `/fail`;
   7. `down -v` (БД уничтожена, сертификат Caddy тоже — он перевыпускается), архив копируется из тома на хост;
   8. `restore.sh --env-only` → сравнение `.env.restored` с исходным `.env` (совпадает побайтно) → `up -d postgres` → `restore.sh --yes` → `up -d`;
   9. `smoke.ts verify`: вход под тем же аккаунтом, sync, расшифрованная запись совпадает с сохранённой;
   10. `down -v` в `trap`.
3. Логи compose выгружаются артефактом при падении.

Задача `check`: `actions/cache` для `~/.cache/ms-playwright` с ключом по версии Playwright из lockfile; `playwright install --with-deps` остаётся (при попадании в кэш он ставит только системные зависимости).

## 7. Хвосты прошлых этапов

Выполняются первой задачей этапа.

1. **`#saving` по nonce (4b).** Карта незавершённых сохранений в `ExtensionController` ключуется nonce сессии плашки, а не `tabId`. Повторное решение той же плашки во время записи получает результат её записи; решение новой плашки на той же вкладке выполняется само и пишет свою отправку. Две одновременные записи одной записи хранилища разрешаются существующим повтором `commitSave` после конфликта. Тест: две плашки подряд при медленной записи, обе отправки записаны.
2. **Подсказка `current/old` (4b).** `CURRENT_HINT` проверяется только по `name` и `id`, без `placeholder`. Поле `type=password` с placeholder «must differ from your old password» в форме регистрации классифицируется как новое. Юнит-тест в `fields`.
3. **`exportSnapshot` (3).** Возвращает также `corrupt: number` — число живых записей, которые не удалось расшифровать. `ExportCard` при `corrupt > 0` показывает предупреждение «N повреждённых записей не попадут в файл» и требует явного подтверждения перед зашифрованным и открытым экспортом. Тесты в `vault-store` и компонентный тест карточки.
4. **Замена токена (2b).** `signIn` и `completeTwoFactor` перед сохранением нового токена отзывают прежний сохранённый токен через `auth.logout(previous)` (best effort), если он есть и отличается. Тест в `vault-store`: старый токен получил `POST /auth/logout`.
5. **Кэш Playwright в CI (2b)** — раздел 6.

## 8. Структура

```
deploy/
  docker-compose.yml          боевой
  docker-compose.dev.yml      как было
  .env.example
  init.sh  update.sh  restore.sh
  caddy/Dockerfile  caddy/Caddyfile
  server/Dockerfile
  backup/Dockerfile  backup/pm-backup  backup/{lib,backup,verify,restore}.sh
  test/roundtrip.sh  test/compose.test.yml  test/ping-server.mjs  (клиент smoke: apps/web/e2e/deploy-smoke.ts, R4)
.dockerignore                 node_modules, dist, .env, deploy/.env*, test-results
docs/operations/install.md  restore.md  update.md
```

`.gitignore` дополняется `deploy/.env.restored*` и `deploy/rclone.env`.

## 9. Тестирование

| Уровень | Что проверяется |
|---|---|
| Vitest `apps/server` | `runMigrations` с явной папкой; бандл не нужен для тестов |
| Vitest `@pm/client`, `apps/extension`, `apps/web` | хвосты раздела 7 |
| `shellcheck` | все shell-скрипты |
| `roundtrip.sh` (CI `deploy`) | сборка образов, Caddy (TLS, SPA, заголовки, прокси), закрытость postgres, бэкап, проверка восстановления, ротация, ping успеха и ошибки, `--env-only`, полное восстановление, расшифровка записи после восстановления |
| Вручную, по `install.md` | первый запуск на настоящем домене с Let's Encrypt (в CI — внутренний CA Caddy для `localhost`) |

## 10. Уточнения при планировании

**R1.** Предупреждение о повреждённых записях считается в `ExportCard` по расшифрованному снимку (`snapshot.items`, он уже есть в интерфейсе); `exportSnapshot()` и `ExportSnapshot` не меняются. Поведение закреплено юнит-тестом нового помощника `unexportableCount`. Раздел 7, пункт 3, читается с этой поправкой.

**R2.** `pm-backup restore-env` печатает архивный `.env` на stdout, хост-скрипт перенаправляет его в `.env.restored` (права 600). Каталога `restore-out/` для записи нет. `restore.sh --env-only` запускает образ backup обычным `docker run` (образ собирается на месте `docker build`), потому что на новом VPS без `.env` compose отказывается разбирать compose-файл.

**R3.** Caddy занимает порты 80 и 443 через sysctl `net.ipv4.ip_unprivileged_port_start=0` вместо `cap_add: NET_BIND_SERVICE`: при `no-new-privileges` файловая возможность на `/usr/bin/caddy` не применяется, а sysctl не требует ни одной capability. Раздел 2.1 читается с этой поправкой.

**R4.** Клиент smoke лежит в `apps/web/e2e/deploy-smoke.ts`: `@pm/web` уже зависит от `@pm/client`, `@pm/crypto`, `@pm/vault` и `tsx`, а `tsconfig.node.json` проверяет типы `e2e/`. Вместо `deploy/test/smoke.ts` из раздела 6.

**R5.** Тестовый ping-сервер — `deploy/test/ping-server.mjs` на `node:24-alpine` (этот образ сборка уже скачивает). Вместо `ping-server.sh`.

**R6.** `ACME_EMAIL` обязателен: директива `email` в Caddy не принимает пустое значение.

**R7.** Настройки rclone (`RCLONE_CONFIG_*`) лежат в необязательном `deploy/rclone.env`, который подключается через `env_file` только к `backup`. Compose не умеет пробрасывать переменные по префиксу, а подключение всего `.env` отдало бы backup секреты сервера.

**R8.** Еженедельные и ежемесячные копии загружаются из того же локального зашифрованного файла, что и ежедневная (тот же `.partial` и проверка размера), а не копируются с remote на remote: один путь кода и пренебрежимо малый дополнительный трафик. Шаги 10 раздела 4.1 читаются с этой поправкой.

**R9.** Тестовые и эксплуатационные переключатели: `PM_BACKUP_DOW` и `PM_BACKUP_DOM` подменяют день недели и число месяца по UTC (`7` и `01` включают weekly с проверкой и monthly); `PM_ENV_FILE` указывает монтируемый в backup и используемый скриптами хоста файл окружения; `PM_COMPOSE` заменяет команду `docker compose …` в скриптах хоста; `update.sh --no-pull` пропускает `git pull`. `pm-backup cron` не стартует (код 1), если не заданы `AGE_RECIPIENT` или `BACKUP_REMOTE` либо получатель не является ключом `age`.

## 11. Отклонения при реализации

1. **Восстановление через побочную базу.** `pm-backup restore` разворачивает дамп в побочную базу `pm_restore`, сверяет её с манифестом и только потом удаляет `pm` (`WITH FORCE`) и переименовывает `pm_restore`. Неудачное восстановление или сверка оставляют рабочую базу нетронутой. Раздел 4.3, шаг 4, читается так, а не как «`DROP` и `CREATE` перед `pg_restore`».
2. **`pm-backup cron`** запускает `exec /usr/bin/supercronic` с абсолютным путём: supercronic как PID 1 перезапускает себя через `argv[0]`, и короткое имя вызывало бесконечные перезапуски.
3. **Сигналы и ошибки чтения состояния.** Скрипты backup перехватывают INT, TERM и HUP, чтобы временная база `pm_verify_*` и каталог `/work` всегда удалялись. Любая ошибка запроса `db_state` фатальна: «cannot read the database state».
4. **Caddy** работает от uid 10002 и занимает 80/443 через sysctl (R3). В лог попадает безвредное предупреждение «failed to install root certificate».
5. **Изменения только для тестов в `roundtrip.sh`:** `curl --ssl-no-revoke` (нужен для Schannel в Windows, OpenSSL его игнорирует); каждый конвейер в `grep -q` заменён на «сохранить вывод, затем grep» (pipefail и SIGPIPE); проверка порта postgres принимает `:<ненулевой порт>`, потому что Compose v5 печатает `:0`; клиент smoke запускается под `env -u MSYS_NO_PATHCONV`, иначе shim pnpm ломается в Git Bash.
6. **`restore.sh`** вычисляет свой каталог через `pwd -W` с запасным `pwd`, чтобы в Git Bash под Windows `docker build` получал приемлемый путь.
7. **Ping-сервер в `compose.test.yml`** монтируется как `./test/ping-server.mjs`, потому что относительные пути разрешаются от `deploy/`.
8. **Права `.env` — `640`, группа `10001`** (вместо `600` в разделах 2, 4.3, 5 и R2). Контейнер `backup` (uid/gid 10001) читает bind-mount `.env`, а на Linux действуют права файла на хосте. `init.sh` и `restore.sh` (для `.env.restored`) пробуют `chgrp 10001` и только после успеха ставят `640`; если не вышло, файл остаётся `600`, а скрипт печатает `sudo chgrp 10001 <путь> && sudo chmod 640 <путь>` и завершается успешно. `pm-backup cron` проверяет читаемость `/config/.env` при старте; сообщение называет команду исправления.
9. **Ключ `age` передаётся через stdin** (`pm-backup restore|restore-env <архив> -`): контейнер один раз копирует stdin в файл в tmpfs `/work` (umask 077). Путь к файлу по-прежнему принимается. Хост-скрипт `restore.sh` копирует архив (только шифротекст) в свежий каталог `mktemp -d` с правами `0755`/`0644` и удаляет его по EXIT, INT, TERM, HUP. Ключ на диске не расширяется. `--env-only` запускает `docker run -i` с `--read-only`, tmpfs `/tmp` и `/work`, `--cap-drop ALL` и `no-new-privileges`. Нечитаемый ключ на хосте даёт «cannot read the identity file», а не «wrong identity».
10. **Ротация: сбой `rclone lsf` фатален, кроме кода 3.** Код 3 у rclone — «directory not found»: на локальном или sftp-хранилище каталога `weekly/` или `monthly/` нет до первой загрузки в него, и ночной бэкап в будний день иначе падал бы. Такой уровень считается пустым; любой другой сбой листинга завершает запуск с «prune: cannot list <tier>» до удалений.
11. **Шаблоны в `.dockerignore`** записаны как `**/*.key`, `**/*.age`, `**/*.age.partial`, `**/pm-backup*.key`: без `**/` они действуют только в корне контекста. В `.gitignore` — те же шаблоны без префикса (git применяет их на любой глубине).
12. **`roundtrip.sh` на Linux** после последнего `set_env` выполняет `chgrp 10001` (или `sudo -n chgrp 10001`) для `.env`: `sed -i` пересоздаёт файл с группой пользователя. Ключи `age.key` и `other.key` получают права `600`.

**Известные ограничения.** Неудачный `pm-backup restore` оставляет `server` остановленным: оператор выполняет `docker compose up -d server`. rclone печатает безвредное NOTICE «Config file not found». Тестами проверен только remote в виде локального каталога, поэтому после настройки настоящего remote оператор один раз запускает `docker compose run --rm backup backup` и проверяет появление архива. `update.sh` игнорирует неизвестные аргументы. CI на этой ветке ещё не запускался.
