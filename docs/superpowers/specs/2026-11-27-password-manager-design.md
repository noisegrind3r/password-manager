# Менеджер паролей — архитектурная спецификация

- **Дата:** 2026-11-27
- **Статус:** утверждена в обсуждении, ожидает финального ревью
- **Референс:** LastPass (без платных функций, проще)

## 1. Цели и рамки

### 1.1 Назначение

Self-hosted менеджер паролей для себя, семьи или небольшой команды (до ~50 пользователей) на собственном VPS. Архитектура допускает последующее превращение в публичный сервис с открытой регистрацией.

### 1.2 Критерии успеха

1. Zero-knowledge: ни сервер, ни его администратор, ни утечка БД или бэкапа не раскрывают содержимое хранилищ.
2. Вход защищён вторым фактором (TOTP, WebAuthn, recovery-коды). Аппаратные ключи не обязательны: TOTP полностью закрывает второй фактор.
3. Пароли из LastPass переносятся без потерь, с отчётом о строках, которые не удалось разобрать.
4. Расширение Chrome заполняет логин и пароль на сайтах по действию пользователя и предлагает сохранять новые пароли.
5. Данные переживают потерю сервера: серверные бэкапы плюс пользовательский зашифрованный экспорт.

### 1.3 Входит в первую версию

- Типы записей: **логин** (URL, логин, пароль, TOTP-секрет, заметка) и **защищённая заметка**.
- Генератор паролей и парольных фраз, папки (без вложенности), избранное.
- Аудит: слабые, повторяющиеся и старые пароли (на клиенте), проверка утечек через HIBP (k-анонимность).
- TOTP-коды из записей, история изменений пароля (последние 10).
- 2FA: TOTP, WebAuthn (аппаратные ключи и платформенные аутентификаторы), recovery-коды.
- Регистрация по инвайтам или открытая (настройка инстанса), админка.
- Импорт из LastPass CSV. Экспорт зашифрованный и открытый (CSV/JSON).
- Серверные зашифрованные бэкапы с проверкой восстановления.
- Расширение Chrome (MV3) с офлайн-кэшем только на чтение.

### 1.4 Вне рамок первой версии (архитектура допускает)

| Функция | Что заложено сейчас |
|---|---|
| Общий доступ (общие папки) | Пара ключей X25519 у каждого пользователя, отдельный `itemKey` на запись |
| Банковские карты, личности | Типизированный `ItemPayload` (discriminated union) |
| Вложения | — (нужно файловое хранилище) |
| Мобильное приложение | Версионированный REST API, Bearer-токены, `device_type = mobile` |
| Разблокировка через Windows Hello / Touch ID (WebAuthn PRF) | Разделение «сессия / блокировка» |
| OPAQUE вместо `authKey` | Шаг входа изолирован, перешифрование данных не потребуется |
| Подтверждение нового устройства по email | Таблица `sessions`, поддержка SMTP |
| Push-синхронизация (SSE) | Ревизионная синхронизация |

**Не делаем принципиально:** автозаполнение при загрузке страницы, подсказку к мастер-паролю, разблокировку по PIN, восстановление мастер-пароля, клиентские TLS-сертификаты (mTLS).

## 2. Стек

| Слой | Технологии |
|---|---|
| Язык | TypeScript везде |
| Монорепо | pnpm workspaces |
| Криптография | libsodium (`libsodium-wrappers-sumo`, WASM): Argon2id, XChaCha20-Poly1305, BLAKE2b KDF, X25519 |
| Сервер | Fastify, Zod, Drizzle ORM + drizzle-kit, PostgreSQL, `@simplewebauthn/server`, `pino`; TOTP — собственная реализация RFC 6238 |
| Веб | React + Vite |
| Расширение | Chrome Manifest V3, WXT (Vite), React для popup |
| Вспомогательные | `papaparse` (CSV), `tldts` (Public Suffix List), `zxcvbn` (оценка пароля) |
| Деплой | docker compose: Caddy (TLS, статика, заголовки), server, postgres, backup (cron + pg_dump + age + rclone) |
| Тесты | Vitest, Testcontainers, Playwright |
| Линтер и форматтер | Biome (typescript-eslint не поддерживает TypeScript 7) |
| CI | GitHub Actions |

## 3. Архитектура

```
┌──────────────────────┐   ┌──────────────────────┐   ┌───────────────────┐
│  web (React SPA)     │   │ extension (MV3)      │   │ mobile (позже)    │
└─────────┬────────────┘   └─────────┬────────────┘   └─────────┬─────────┘
          │        все клиенты используют packages/shared      │
          └──────────────── HTTPS / JSON REST /api/v1 ──────────┘
                                     │
                          ┌──────────▼──────────┐
                          │ Caddy               │  TLS, HSTS, CSP, статика web
                          └──────────┬──────────┘
                          ┌──────────▼──────────┐      ┌──────────────────┐
                          │ server (Fastify)    │─────►│ PostgreSQL       │
                          └─────────────────────┘      └────────▲─────────┘
                                                       ┌────────┴─────────┐
                                                       │ backup           │
                                                       └──────────────────┘
```

### 3.1 Пакеты

| Пакет | Ответственность | Зависит от |
|---|---|---|
| `packages/shared/crypto` | KDF, вывод ключей, шифрование и расшифровка блобов, X25519. **Единственное место, где вызывается libsodium.** | libsodium |
| `packages/shared/vault` | Типы и Zod-схемы записей, генератор паролей, аудит, HIBP-клиент, генерация TOTP-кодов | crypto |
| `packages/shared/api` | Zod-схемы запросов и ответов (общие с сервером), типизированный HTTP-клиент | — |
| `packages/shared/import` | Парсер LastPass CSV, открытый экспорт CSV/JSON, зашифрованный экспорт и импорт | vault, crypto |
| `apps/server` | REST API. Из криптографии содержит только хэширование `authKey`, шифрование TOTP-секретов серверным ключом и проверку 2FA. | Fastify, Drizzle |
| `apps/web` | SPA хранилища, импорт и экспорт, настройки, админка | shared/* |
| `apps/extension` | Автозаполнение, popup, офлайн-кэш | shared/* |
| `deploy/` | `docker-compose.yml`, Caddyfile, образ backup, `restore.sh` | — |

### 3.2 Принципы

1. Сервер хранит и отдаёт непрозрачные блобы. Вся работа с открытыми данными (поиск, аудит, импорт, сопоставление URL) выполняется на клиенте.
2. Криптография сосредоточена в `shared/crypto` и покрыта тестами на эталонных векторах.
3. Веб-клиент раздаётся тем же инстансом, без сторонних скриптов и CDN.
4. API версионируется (`/api/v1`) и годится для мобильного клиента без изменений.

## 4. Криптография

### 4.1 Иерархия ключей

```
masterPassword + kdfSalt (16 B, случайная, на пользователя)
  └─ Argon2id (m = 64 MiB, t = 3, p = 1) ─► masterKey (32 B)       [только на клиенте]
       ├─ crypto_kdf_derive_from_key(ctx "enc")  ─► encKey          [только на клиенте]
       └─ crypto_kdf_derive_from_key(ctx "auth") ─► authKey  ─► сервер хранит crypto_pwhash_str(authKey)

userKey (32 B, случайный)      protectedUserKey    = AEAD(encKey,  userKey)
X25519 keypair                 encryptedPrivateKey = AEAD(userKey, privateKey); publicKey открыт
itemKey (32 B, на запись)      encryptedItemKey    = AEAD(userKey, itemKey,  AAD = userId|itemId)
                               encryptedData       = AEAD(itemKey, payload,  AAD = userId|itemId)
folder name                    encryptedName       = AEAD(userKey, name,     AAD = userId|folderId)
```

- **AEAD:** XChaCha20-Poly1305 IETF. Формат блоба: `version (1 B) | nonce (24 B) | ciphertext+tag`, кодировка base64. Текущая версия `1`.
- **AAD** привязывает шифротекст к пользователю и объекту и не даёт серверу подменять или переставлять блобы.
- Сервер видит в открытом виде только `id, type, folderId, revision, createdAt, updatedAt, deletedAt`. Названия, URL и имена папок зашифрованы.
- Параметры KDF хранятся у каждого пользователя. Повысить их можно через смену мастер-пароля.

### 4.2 Требования к мастер-паролю

Не короче 12 символов, оценка `zxcvbn` ≥ 3. Если пароль найден в HIBP, клиент показывает предупреждение (не блокирует). Проверка на клиенте при регистрации и смене пароля.

## 5. Аутентификация и сессии

### 5.1 Регистрация

1. Режим инстанса `registration_mode`: `invite` (по умолчанию) или `open`. В режиме `invite` нужен действующий инвайт-токен.
2. Клиент проверяет мастер-пароль (4.2), генерирует `kdfSalt`, `userKey` и пару X25519, выводит ключи.
3. `POST /auth/register {email, kdfSalt, kdfParams, authKey, protectedUserKey, publicKey, encryptedPrivateKey, inviteToken?}`.
4. Если настроен SMTP, сервер отправляет письмо для подтверждения email. Без SMTP `email_verified` выставляется по инвайту. Режим `open` можно включить, только если настроен SMTP, и вход разрешается после подтверждения email. SMTP и подтверждение email в этап 1 не входят: до их появления сервер отклоняет `registration_mode = open`.
5. Если `require_2fa = true`, после входа доступ к хранилищу закрыт, пока пользователь не настроит 2FA.
6. Клиент предлагает распечатать «аварийный лист» и явно предупреждает, что мастер-пароль восстановить нельзя.

Первый администратор создаётся командой `server create-admin` (выводит одноразовый инвайт с ролью admin).

### 5.2 Вход

```
POST /auth/prelogin {email}  → {kdfSalt, kdfParams}
     Для неизвестного email: kdfSalt = HMAC(SERVER_SECRET, email)[:16], параметры по умолчанию.
POST /auth/login {email, authKey, deviceName, deviceType}
     → без 2FA: 200 {status: "ok", userId, sessionToken, accountKeys: {protectedUserKey, encryptedPrivateKey, publicKey}}
     → с 2FA:   200 {status: "two_factor_required", challengeToken (TTL 5 мин), methods, webauthnOptions?}
POST /auth/2fa {challengeToken, method, code | assertion} → как успешный login
```

- Неверный пароль и неизвестный email дают одинаковый ответ `invalid_credentials`. Время ответа выравнивается вычислением хэша по фиктивному значению.
- **TOTP:** RFC 6238 (HMAC-SHA1, 6 цифр), шаг 30 с, окно ±1. `last_used_step` защищает от повторного использования кода. Секрет шифруется ключом `TOTP_ENCRYPTION_KEY`.
- **WebAuthn:** `@simplewebauthn/server`, `userVerification: preferred`, у пользователя может быть несколько аутентификаторов с именами. Проверяется `sign_count`.
- **Recovery-коды:** 10 штук, хранятся хэшами, одноразовые. Пользователю показывается остаток, коды можно перевыпустить.
- **Rate limiting:** на `prelogin`, `login`, `register`, `2fa` и `reauth` по IP (30 запросов в минуту). Плюс блокировка по email: 10 неудачных проверок `authKey` за 15 минут, одинаково для существующих и несуществующих адресов. На один `challengeToken` не больше 5 попыток.

### 5.3 Сессия и блокировка

- **Сессия:** непрозрачный случайный токен (32 B) на устройство, передаётся в `Authorization: Bearer`. Cookies не используются. В БД хранится SHA-256 токена. Истекает через 30 дней простоя, абсолютный срок 90 дней. Пользователь видит список устройств и может отозвать любое.
- **Блокировка:** стирание `userKey` и расшифрованных данных из памяти. По умолчанию после 15 минут бездействия (настраивается), при закрытии браузера и вручную. Разблокировка проверяет мастер-пароль локально, расшифровкой `protectedUserKey`, без запроса к серверу.

### 5.4 Чувствительные операции

Смена мастер-пароля, включение, изменение и отключение 2FA, перевыпуск recovery-кодов, удаление аккаунта и любой экспорт требуют недавней повторной проверки, иначе сервер отвечает `reauth_required`. Проверка — это 5-минутное окно на сессии (`sessions.reauth_until`). Окно открывают вход и `POST /account/reauth {authKey}`: если включена 2FA, он возвращает challenge, который подтверждается через `POST /account/reauth/2fa`.

- **Смена мастер-пароля:** клиент выводит новые ключи и перешифровывает только `userKey`. Отправляет `{kdfSalt, kdfParams, authKey, protectedUserKey}` (новые значения) в открытом окне повторной проверки. Сервер отзывает все сессии, кроме текущей.
- **Удаление аккаунта** физически удаляет все данные пользователя, включая его `security_events`. Остаётся одна обезличенная запись `account_deleted`. Последний активный администратор удалить свой аккаунт не может.

### 5.5 Администрирование

Администратор выпускает и отзывает инвайты, видит список пользователей (email, дата регистрации, наличие 2FA, последняя активность), отключает и удаляет пользователей, меняет `registration_mode` и `require_2fa`. Доступа к содержимому хранилищ у него нет.

## 6. Модель данных

| Таблица | Поля |
|---|---|
| `users` | `id uuid, email text unique (нормализованный: trim + lowercase), email_verified, kdf_salt, kdf_params jsonb, auth_hash, protected_user_key, public_key, encrypted_private_key, role (user\|admin), disabled_at, vault_revision bigint, purge_revision bigint, settings jsonb, created_at, updated_at` |
| `sessions` | `id, user_id, token_hash, device_name, device_type (web\|extension\|mobile), reauth_until, created_at, last_used_at, expires_at` |
| `auth_challenges` | `id, kind (login\|reauth\|webauthn_register), user_id, session_id?, token_hash?, webauthn_challenge?, device_name?, device_type?, attempts, expires_at, created_at` |
| `totp_secrets` | `user_id PK, encrypted_secret, last_used_step, enabled_at` |
| `webauthn_credentials` | `id, user_id, credential_id unique, public_key, sign_count, transports, name, created_at, last_used_at` |
| `recovery_codes` | `id, user_id, code_hash, used_at` |
| `invites` | `id, token_hash, created_by, role, email?, expires_at, used_by, used_at` |
| `folders` | `id uuid (клиентский), user_id, encrypted_name, revision, created_at, updated_at, deleted_at` |
| `items` | `id uuid (клиентский, v7), user_id, folder_id?, type (login\|note), encrypted_item_key, encrypted_data, revision, created_at, updated_at, deleted_at` |
| `security_events` | `id, user_id?, type, ip, user_agent, created_at` |
| `instance_settings` | одна строка: `registration_mode, require_2fa` |

- `id` записей и папок генерирует клиент (они нужны для AAD до шифрования). Вставка с `id`, занятым другим пользователем, отклоняется.
- `users.settings` — несекретные пользовательские настройки, общие для всех клиентов, проверяются Zod-схемой: `{ defaultUriMatch: "domain" | "host", lockTimeoutMinutes: number }`. По умолчанию `{ "domain", 15 }`.
- Корзина: `deleted_at`. Записи старше 30 дней в корзине удаляются окончательно фоновой задачей сервера.
- Типы `security_events`: `login_success, login_failed, 2fa_failed, password_changed, 2fa_enabled, 2fa_disabled, recovery_used, recovery_regenerated, session_revoked, export, import, account_deleted`.

### 6.1 Содержимое записи (зашифрованный JSON)

```ts
type ItemPayload = {
  schemaVersion: 1;
  name: string;
  notes?: string;
  favorite: boolean;
} & (
  | {
      type: "login";
      login: {
        username?: string;
        password?: string;
        totp?: string; // otpauth:// URI или base32-секрет
        uris: { uri: string; match: "domain" | "host" | "exact" | "never" }[];
      };
      passwordHistory: { password: string; changedAt: string }[]; // не более 10
    }
  | { type: "note" }
);
```

Поле `type` в открытых метаданных записи обязано совпадать с `type` внутри payload. Клиент проверяет это после расшифровки.

## 7. API `/api/v1`

```
auth      POST /auth/prelogin | /auth/register | /auth/login | /auth/2fa | /auth/logout
account   GET  /account                PUT /account/password       DELETE /account
          GET  /account/sessions       DELETE /account/sessions/:id
          GET  /account/events
          GET|PUT /account/settings
2fa       POST /2fa/totp/setup | /2fa/totp/confirm        DELETE /2fa/totp
          POST /2fa/webauthn/options | /2fa/webauthn/verify     DELETE /2fa/webauthn/:id
          POST /2fa/recovery/regenerate
vault     GET  /sync?since=<revision>
          POST /items      PUT /items/:id      DELETE /items/:id          (в корзину)
          POST /items/:id/restore              DELETE /items/:id?permanent=true
          POST /items/batch                    (до 5000 записей, одна транзакция)
          POST /folders    PUT /folders/:id    DELETE /folders/:id
reauth    POST /account/reauth | /account/reauth/2fa   (открывает 5-минутное окно повторной проверки)
export    POST /account/export-auth            (требует окно повторной проверки, пишет событие export)
admin     GET|POST /admin/invites   DELETE /admin/invites/:id
          GET /admin/users   POST /admin/users/:id/disable | /enable   DELETE /admin/users/:id
          GET|PUT /admin/settings
health    GET /health
```

- Все тела запросов и ответов описаны Zod-схемами в `shared/api` и проверяются на обеих сторонах.
- Лимиты: `encrypted_data` ≤ 64 КБ, тело запроса ≤ 1 МБ, для `/items/batch` ≤ 20 МБ.
- Удаление папки переносит её записи в «без папки» (`folder_id = null`), записи не удаляются.

### 7.1 Синхронизация

- Любое изменение в одной транзакции увеличивает `users.vault_revision` и записывает новое значение в `revision` изменённой строки.
- `GET /sync?since=<rev>` возвращает папки и записи с `revision > since` (включая tombstone с `deletedAt`) и текущую `revision`. Полный снимок (`full: true`) возвращается без `since`, а также когда `since < purge_revision` (было жёсткое удаление) или `since` больше текущей ревизии (сервер восстановлен из бэкапа). Вместе с ним приходят `protectedUserKey`, `kdfParams` и `settings`, чтобы клиент заметил смену мастер-пароля или настроек на другом устройстве.
- `PUT /items/:id` и `PUT /folders/:id` требуют `If-Match: <revision>`. При несовпадении сервер отвечает `409 conflict` с актуальной версией, клиент предлагает выбрать «мою» или «серверную».
- Клиенты синхронизируются при разблокировке, при открытии popup, после своих изменений и каждые 5 минут, пока хранилище разблокировано.

## 8. Расширение Chrome

### 8.1 Компоненты и граница доверия

| Компонент | Зона | Роль |
|---|---|---|
| Service worker | доверенная | Сессия, синхронизация, ключи (`chrome.storage.session`), офлайн-кэш (`chrome.storage.local`), сопоставление URL, шифрование новых записей |
| Popup | доверенная | Поиск, копирование, заполнение, генератор, TOTP-коды |
| Inline-фрейм (`web_accessible_resources`) | доверенная | Выпадающий список аккаунтов, генератор, плашка «Сохранить пароль?» |
| Offscreen document | доверенная | Запись и очистка буфера обмена |
| Content script | **недоверенная** (страница) | Поиск полей, иконка в поле, вставка значений по команде SW, перехват отправки формы |

Content script никогда не получает ключи и список записей. Он получает только логин и пароль одной записи, после действия пользователя, для поля, origin фрейма которого совпадает с записью.

### 8.2 Автозаполнение

- Только по действию пользователя: выбор в inline-списке, кнопка в popup, `Ctrl+Shift+L` (когда для сайта ровно одно совпадение). При загрузке страницы ничего не заполняется.
- Сопоставление по `uri.match`:
  - `domain` — eTLD+1 через `tldts`;
  - `host` — точное совпадение хоста;
  - `exact` — точное совпадение URL без query и fragment;
  - `never` — запись исключается из подсказок.
- **Режим по умолчанию** для новых записей задаётся пользовательской настройкой `defaultUriMatch` (`domain` или `host`, изначально `domain`). В каждой записи режим можно переопределить. Импорт из LastPass использует `defaultUriMatch`.
- **Ранжирование совпадений.** Подходящие записи делятся на группы по убыванию точности:
  1. «Этот сайт»: хост URI записи совпадает с хостом страницы (сюда же попадают совпадения `exact` и `host`);
  2. «Другие на `<eTLD+1>`»: совпадение только по домену в режиме `domain`.

  Внутри группы записи упорядочены: сначала избранное, потом по названию. Inline-список и popup показывают группы с заголовками. `Ctrl+Shift+L` заполняет сразу, только если в **первой непустой группе** ровно одна запись, иначе открывает список выбора. Так `pgadmin-stage.site.com` и `pgadmin-prod.site.com` с режимом `domain` видят друг друга только во второй группе, а горячая клавиша на каждом из них подставляет свою запись.
- Для одного сайта допускается любое количество записей. В списке выбора каждая запись показывается с названием и логином.
- Перед вставкой проверяется:
  - origin фрейма, содержащего поле, совпадает с записью;
  - не происходит даунгрейд со схемы `https` записи на `http` страницы;
  - поле видимо (ненулевой размер, `opacity > 0`, в пределах документа).
- Поля ищутся по `autocomplete` (`username`, `current-password`, `new-password`, `one-time-code`), `type=password` и подсказкам в `name`/`id`/`placeholder`. Логин — ближайшее предшествующее поле text или email. За SPA следит `MutationObserver`. При двухшаговом входе логин запоминается на время вкладки.
- TOTP: после заполнения пароля код копируется в буфер, на поле `one-time-code` предлагается подставить его.

### 8.3 Сохранение и обновление паролей

При отправке формы с паролем content script передаёт `{url, username, password}` в SW. Новая запись сохраняет URL страницы (схема, хост, путь, без query и fragment) с режимом `defaultUriMatch`, так что хост всегда известен и ранжирование (8.2) работает даже в режиме `domain`. «Обновить» предлагается, если в первой группе совпадений есть запись с тем же `username`, иначе «Сохранить». После навигации inline-фрейм предлагает «Сохранить» или «Обновить». При обновлении старый пароль переносится в `passwordHistory`. Если сервер недоступен или хранилище заблокировано, плашка сообщает, что сохранить невозможно, и данные не сохраняются.

### 8.4 Хранение, блокировка, буфер

- `chrome.storage.local` хранит шифротексты последней синхронизации, `protectedUserKey`, `kdfSalt` и `kdfParams`, адрес сервера и токен сессии.
- `chrome.storage.session` хранит `userKey`. Блокировка по `chrome.idle` (15 минут по умолчанию), при закрытии браузера и вручную.
- Офлайн: если сервер недоступен, хранилище разблокируется по кэшу и работает только на чтение (просмотр, копирование, заполнение).
- Буфер обмена очищается через 30 секунд, если там всё ещё скопированное расширением значение.

### 8.5 Разрешения и поставка

- Разрешения: `storage`, `idle`, `alarms`, `offscreen`, `scripting`; host permissions `<all_urls>`.
- CSP страниц расширения: стандартная для MV3 плюс `'wasm-unsafe-eval'`.
- При первом запуске пользователь вводит адрес сервера.
- Поставка: unlisted-публикация в Chrome Web Store. Для разработки — Load unpacked.

## 9. Веб-хранилище

Разделы:
- **Хранилище:** список, поиск, папки, избранное, корзина. Карточка записи с генератором, TOTP-кодом и историей паролей.
- **Аудит:** слабые, повторяющиеся, старые (не менялись больше года) и найденные в HIBP пароли.
- **Импорт и экспорт.**
- **Настройки:** смена мастер-пароля, 2FA (TOTP с QR-кодом, WebAuthn-аутентификаторы, recovery-коды), сессии и устройства, журнал событий, тайм-аут блокировки, удаление аккаунта.
- **Админка** (только для admin).

Открытые данные никогда не пишутся в localStorage или IndexedDB. Ключи живут только в памяти вкладки.

## 10. Импорт, экспорт, бэкапы

### 10.1 Импорт из LastPass

Импорт выполняется полностью в веб-клиенте, CSV на сервер не передаётся.

| LastPass | Запись |
|---|---|
| `url == "http://sn"` | `type: note`, `notes = extra` (включая структурированные `NoteType:...` как текст) |
| `url` | `login.uris = [{uri, match: defaultUriMatch}]` (пустой URL даёт пустой список) |
| `username`, `password`, `totp` | соответствующие поля `login` |
| `extra` (у логинов) | `notes` |
| `name` | `name`. Если пусто, берётся хост URL, иначе «Без названия». |
| `grouping` | Папка. Путь `A\B` становится именем «A/B», префикс `Shared-` сохраняется в имени. Пустое значение — без папки. |
| `fav` | `favorite = (fav === "1")` |

Шаги:
1. Разбор CSV (`papaparse`), декодирование HTML-сущностей, валидация по Zod-схеме. Невалидные строки попадают в отчёт с номером строки и причиной.
2. Предпросмотр: количество логинов, заметок и папок, ошибки, дубликаты (совпадение eTLD+1 и `username` с существующими записями или внутри файла). Пользователь выбирает «пропустить дубликаты» или «импортировать всё».
3. Создание недостающих папок и шифрование записей. Затем `POST /folders` для каждой новой папки и один `POST /items/batch`. При ошибке batch ничего не импортируется. Созданные пустые папки остаются, при повторном запуске используются существующие папки с тем же именем.
4. Сервер пишет событие `import`. Клиент напоминает удалить CSV-файл.

### 10.2 Экспорт пользователя

После повторной проверки (`POST /account/export-auth`) доступны:
- **Зашифрованный экспорт** с отдельным паролем экспорта (требования как в 4.2):
  ```json
  {
    "format": "pm-export",
    "version": 1,
    "kdf": { "salt": "<base64>", "params": { "m": 65536, "t": 3, "p": 1 } },
    "data": "<AEAD-блоб: Argon2id(exportPassword) → ключ, payload = JSON {folders, items} в открытом виде>"
  }
  ```
  После создания клиент сразу расшифровывает файл для проверки. Импорт такого файла доступен на любом инстансе: записи получают новые `id` и `itemKey`.
- **Открытый экспорт:** CSV в формате LastPass (для переезда) или JSON. Перед выгрузкой показывается явное предупреждение.

### 10.3 Серверные бэкапы

Контейнер `backup`:
1. По расписанию (по умолчанию ежедневно в 03:00): `pg_dump -Fc` плюс `.env`, упакованные в tar.
2. Шифрование `age -r <AGE_RECIPIENT>`. На сервере хранится только публичный ключ, приватный админ держит офлайн.
3. Отправка через `rclone` в настроенное хранилище (S3/B2/SFTP/локальный каталог).
4. Ротация: 7 ежедневных, 4 еженедельных, 6 ежемесячных копий (через env).
5. Еженедельная проверка восстановления: свежий дамп разворачивается во временную БД, сверяются версия схемы и количество строк основных таблиц с исходной БД. Результат пишется в лог и, если задан `BACKUP_PING_URL`, отправляется туда как успех или ошибка. Ошибка бэкапа тоже отправляется в ping.
6. `deploy/restore.sh <архив> <age-identity>` восстанавливает БД и `.env`. Пошаговая инструкция лежит в `docs/operations/restore.md`.

Скрипт обновления инстанса выполняет внеочередной бэкап перед `server migrate`.

## 11. Обработка ошибок

**Формат ошибок API:** RFC 9457 `application/problem+json` с полем `code`.

| `code` | HTTP | Поведение клиента |
|---|---|---|
| `invalid_credentials` | 401 | Общее сообщение о неверных данных |
| `invalid_two_factor` | 401 | Неверный второй фактор или истёкший challenge |
| `invalid_invite` | 400 | Инвайт недействителен |
| `account_disabled` | 403 | Сообщение «Аккаунт отключён администратором» |
| `two_factor_setup_required` | 403 | Экран настройки 2FA (политика инстанса) |
| `internal_error` | 500 | Общее сообщение об ошибке |
| `reauth_required` | 403 | Запрос мастер-пароля и 2FA |
| `session_expired` | 401 | Повторный вход. Локальный зашифрованный кэш сохраняется. |
| `forbidden` | 403 | Сообщение «Нет доступа» |
| `not_found` | 404 | Обновление синхронизацией |
| `rate_limited` | 429 | Обратный отсчёт по `Retry-After` |
| `conflict` | 409 | Диалог выбора версии |
| `validation_error` | 400 | Ошибки у полей |

**Клиент:**
- Запись, которую не удалось расшифровать, отображается как «повреждённая запись» с её `id`. Остальное хранилище работает.
- Сетевая недоступность переводит клиент в режим только для чтения с баннером.

**Сервер:**
- `pino` с redaction полей `authorization`, `authKey`, `*AuthKey`, `encrypted*`, `code`, `sessionToken`, `challengeToken`. Тела auth- и vault-запросов не логируются.
- Многошаговые изменения выполняются в транзакциях. Остановка корректная: сервер дожидается завершения текущих запросов.

## 12. Усиление безопасности

- **Caddy:**
  - автоматический TLS, `Strict-Transport-Security: max-age=31536000; includeSubDomains`;
  - `Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://api.pwnedpasswords.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;
  - `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, минимальный `Permissions-Policy`.
- **Контейнеры:** работают не от root, файловая система только для чтения (кроме нужных томов), PostgreSQL только во внутренней сети.
- **Секреты:** `SERVER_SECRET` и `TOTP_ENCRYPTION_KEY` генерирует `server init` в `.env`. `.env` в `.gitignore`.
- **Авторизация:** фильтр по `user_id` из сессии встроен в слой доступа к данным (`items` и `folders` без него недоступны), а не в обработчики.
- **Сравнения секретов** в постоянном времени.
- **Зависимости:** lockfile, `pnpm audit` в CI. Клиентская криптография только через `@pm/crypto` (libsodium). Серверная собрана в `apps/server/src/security/`: libsodium плюс `node:crypto` для SHA-256 и HMAC-SHA1 (TOTP).

## 13. Тестирование

| Уровень | Инструменты | Проверки |
|---|---|---|
| `shared/crypto` | Vitest (Node и браузерный режим) | Эталонные векторы вывода ключей. Шифрование туда и обратно. Подмена AAD, nonce или шифротекста приводит к ошибке. Одинаковый результат в Node и в браузере. |
| `shared/vault` | Vitest | Генератор (длина, алфавиты, энтропия), аудит, TOTP по векторам RFC 6238, HIBP-клиент с моком |
| `shared/import` | Vitest + фикстуры | LastPass CSV: заметки, группы, HTML-сущности, Unicode, пустые поля, битые строки. Зашифрованный экспорт туда и обратно. |
| `apps/server` | Vitest + Testcontainers (PostgreSQL) + `fastify.inject` | Регистрация, вход, все методы 2FA, rate limiting, сессии и отзыв, ревизии и конфликты, **изоляция пользователей**, `reauth_required`, админские права |
| `apps/web` | Playwright | Регистрация → TOTP → вход → запись → импорт LastPass → зашифрованный экспорт → импорт в новый аккаунт. WebAuthn через виртуальный аутентификатор. |
| `apps/extension` | Playwright с загруженным расширением + тестовые страницы | Простой и двухшаговый вход, SPA, сохранение пароля. Негативные кейсы: чужой iframe, скрытое поле, http-даунгрейд. |
| `deploy/` | CI-скрипт | dump → age → restore → сверка |

CI: lint, typecheck, тесты, сборка Docker-образов и zip-архива расширения.

## 14. Порядок реализации

Каждый этап получает отдельный план реализации и даёт результат, который можно проверить сам по себе.

1. **Ядро:** монорепо, `shared/crypto`, `shared/vault` (модель), `shared/api`, сервер (регистрация, вход, 2FA, сессии, sync, CRUD, админ-эндпоинты), docker compose для разработки.
2. **Веб-хранилище:** интерфейс хранилища, генератор, аудит и HIBP, настройки 2FA и сессий, админка.
3. **Импорт и экспорт:** LastPass CSV, зашифрованный и открытый экспорт.
4. **Расширение Chrome.**
5. **Бэкапы и эксплуатация:** контейнер backup, проверка восстановления, production compose, документация.
