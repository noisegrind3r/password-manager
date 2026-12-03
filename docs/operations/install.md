# Установка на VPS

Инструкция для первого развёртывания. Стек: Caddy (TLS и веб), сервер, PostgreSQL и контейнер бэкапов. Всё запускается из каталога `deploy/`.

## 1. Требования

- VPS с Docker Engine и плагином Compose v2.24+;
- домен с A/AAAA-записью на VPS;
- открытые порты 80 и 443 (TCP и UDP);
- `git`, `openssl`.

## 2. Ключ бэкапов (на своей машине, не на VPS)

```bash
age-keygen -o pm-backup.key
```

Нужен установленный `age` на вашей машине. Запасной вариант: `docker compose run --rm backup keygen` на сервере печатает ключ в stdout, но тогда приватную часть нужно сразу скопировать с сервера и стереть там (в истории терминала и логах). Строка `# public key: age1…` в выводе — это `AGE_RECIPIENT`. Файл `pm-backup.key` храните офлайн: без него бэкапы не расшифровать. На VPS попадает только публичная часть.

## 3. Установка

```bash
git clone <адрес репозитория> password-manager && cd password-manager/deploy
./init.sh
```

`init.sh` создаёт `.env` с новыми секретами (`POSTGRES_PASSWORD`, `SERVER_SECRET`, `TOTP_ENCRYPTION_KEY`) и отказывается перезаписывать существующий файл. Права файла — `640`, группа — `10001`. Контейнер `backup` работает от uid/gid 10001 и читает `.env` (он кладёт копию в каждый архив); на Linux права файла на хосте действуют и внутри контейнера, поэтому читать `.env` он может только через группу. Если `init.sh` запущен не от root, сменить группу он не сможет и напечатает команду, которую нужно выполнить:

```bash
sudo chgrp 10001 /полный/путь/к/deploy/.env && sudo chmod 640 /полный/путь/к/deploy/.env
```

Проверка: `ls -l .env` показывает `-rw-r-----` и группу `10001`. Без этого контейнер `backup` не стартует с сообщением `config: /config/.env is not readable`, и `update.sh` тоже останавливается на бэкапе.

Откройте `.env` и задайте:

- `PM_DOMAIN` — домен инстанса;
- `ACME_EMAIL` — email для Let's Encrypt (обязателен);
- `AGE_RECIPIENT` — публичный ключ из шага 2;
- `BACKUP_REMOTE` — цель rclone: `remote:путь` или каталог внутри контейнера, например `/backups`.

Остальные переменные (`BACKUP_SCHEDULE`, `BACKUP_KEEP_*`, `BACKUP_PING_URL`, `BACKUP_TMPFS_SIZE`) имеют значения по умолчанию, см. комментарии в `.env`.

**Удалённое хранилище rclone.** Настройки remote передаются переменными окружения в `rclone.env`:

```bash
cp rclone.env.example rclone.env
```

Отредактируйте `rclone.env` по образцу в файле и укажите `BACKUP_REMOTE=<remote>:<путь>` в `.env`. Файл читает только контейнер `backup`. Ключи и пароли хранилища держите только в `rclone.env`, никогда не вписывайте их в `BACKUP_REMOTE` (строкой вида `:s3,access_key_id=…:`): текст ошибок rclone с этим значением попадает в лог и в тело ping об ошибке.

**Локальный каталог.** Если `BACKUP_REMOTE` — путь вроде `/backups`, добавьте том в файл `deploy/docker-compose.override.yml`:

```yaml
services:
  backup:
    volumes: ["/srv/pm-backups:/backups"]
```

Владелец каталога на хосте — UID 10001 (пользователь контейнера):

```bash
sudo mkdir -p /srv/pm-backups && sudo chown 10001:10001 /srv/pm-backups
```

Ручные команды `docker compose …`, запущенные из `deploy/`, подхватывают этот файл сами. Но `update.sh` и `restore.sh` вызывают `docker compose -f docker-compose.yml`, а явный `-f` отключает автозагрузку override-файла: без него бэкап внутри этих скриптов не увидит том. Поэтому запускайте их из `deploy/` так:

```bash
export PM_COMPOSE="docker compose -f docker-compose.yml -f docker-compose.override.yml"
./update.sh
./restore.sh <архив> <ключ>
```

(можно подставить абсолютные пути к обоим файлам и запускать из любого каталога).

Локальный каталог на том же VPS не защищает от потери самого VPS; для настоящей защиты используйте удалённое хранилище.

## 4. Запуск

```bash
docker compose up -d
docker compose run --rm server node dist/cli.js migrate
docker compose run --rm server node dist/cli.js create-admin
```

Первая сборка образов занимает несколько минут. `create-admin` печатает строку «Administrator invite, valid until …», а последней строкой — токен инвайта. Откройте в браузере:

```
https://<PM_DOMAIN>/register?invite=<токен>
```

и зарегистрируйте администратора. Сертификат Let's Encrypt Caddy получает при первом обращении к домену; если страница не открывается, проверьте DNS и порты 80/443 и прочитайте `docker compose logs caddy`.

## 5. Проверка бэкапа

Не ждите ночи: после настройки запустите бэкап вручную.

```bash
docker compose run --rm backup backup
docker compose logs backup
```

В выводе должна быть строка `upload: daily/pm-….tar.age`. Затем убедитесь, что архив лежит в хранилище: `daily/` внутри `BACKUP_REMOTE` содержит файл `pm-<время>.tar.age` (для remote — `rclone ls <remote>:<путь>/daily`, для каталога — `ls /srv/pm-backups/daily`). Если задан `BACKUP_PING_URL`, в сервисе мониторинга должен появиться ping.

Это обязательный шаг: тесты проверяют запись только в локальный каталог, поэтому настоящий remote нужно проверить один раз самому. Сообщение rclone «Config file not found» (NOTICE) безвредно: конфигурация идёт через переменные окружения.

## 6. Мониторинг

`BACKUP_PING_URL` — адрес в стиле healthchecks.io: при успехе выполняется GET на этот URL, при ошибке — POST на `<url>/fail` с последними строками лога. Ошибка самого ping бэкап не прерывает. Настройте в сервисе мониторинга проверку «раз в сутки с запасом» (например, период 1 день и допуск несколько часов): отсутствие успешного ping тоже должно поднимать тревогу.

Контейнер `backup` отказывается стартовать, если `AGE_RECIPIENT` или `BACKUP_REMOTE` пусты, ключ не является публичным ключом `age` или `.env` ему не читается (см. шаг 3). Если `backup` в `docker compose ps` постоянно перезапускается, в `.env` ошибка: читайте `docker compose logs backup`.

Расписание задаёт `BACKUP_SCHEDULE` в UTC (по умолчанию `0 3 * * *`). По умолчанию хранится 7 ежедневных, 4 еженедельных и 6 ежемесячных архивов (`BACKUP_KEEP_DAILY`, `BACKUP_KEEP_WEEKLY`, `BACKUP_KEEP_MONTHLY`).

## 7. Чего не хранить на VPS

- приватный ключ `age` (`pm-backup.key`);
- единственную копию `.env`: в нём `TOTP_ENCRYPTION_KEY`, без которого после восстановления пользователи теряют TOTP. Копия `.env` лежит внутри каждого зашифрованного архива, но держите ещё одну вместе с офлайн-ключом.

Восстановление описано в [restore.md](restore.md), обновление — в [update.md](update.md).
