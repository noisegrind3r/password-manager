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
curl_() { curl -fsS --ssl-no-revoke --cacert "$tmp/root.crt" "$@"; }
# Copies Caddy's local CA root (issued for PM_DOMAIN=localhost) once it exists.
wait_ca() {
  rm -f "$tmp/root.crt"
  for _ in $(seq 60); do
    c cp caddy:/data/caddy/pki/authorities/local/root.crt "$tmp/root.crt" >/dev/null 2>&1 && return 0
    sleep 1
  done
  fail "Caddy issued no local CA certificate"
}
# pnpm's shim breaks under MSYS_NO_PATHCONV, so run it with path conversion on
smoke() { (cd "$root/apps/web" && env -u MSYS_NO_PATHCONV pnpm exec tsx e2e/deploy-smoke.ts "$@"); }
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
set_env BACKUP_REMOTE /backups
set_env BACKUP_KEEP_DAILY 2
set_env BACKUP_PING_URL http://ping:8080/hc

step "build and start"
c build
c run --rm --no-deps -T backup keygen >"$tmp/age.key" 2>/dev/null
chmod 600 "$tmp/age.key" # the operator's key stays private: restore.sh feeds it on stdin
recipient=$(sed -n 's/^# public key: //p' "$tmp/age.key")
[ -n "$recipient" ] || fail "keygen printed no public key"
set_env AGE_RECIPIENT "$recipient"
# group 10001 lets the backup container read .env on Linux (init.sh prints the hint when it
# cannot chgrp). Done after the last set_env: sed -i recreates the file with the runner's group.
if [ "$(uname -s)" = Linux ]; then
  chgrp 10001 "$env_file" 2>/dev/null || sudo -n chgrp 10001 "$env_file" ||
    fail "cannot give $env_file to group 10001"
  chmod 640 "$env_file"
fi
if c run --rm --no-deps -T -e AGE_RECIPIENT=age1notakey backup cron 2>/dev/null; then
  fail "the backup container started with an invalid age recipient"
fi
c up -d --wait
c run --rm -T server node dist/cli.js migrate
wait_ca

step "caddy"
health=$(curl_ "$url/api/v1/health")
grep -q '"ok"' <<<"$health" || fail "API health through Caddy"
headers=$(curl_ -D - -o "$tmp/index.html" "$url/" | tr -d '\r')
csp="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://api.pwnedpasswords.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
grep -iqxF "content-security-policy: $csp" <<<"$headers" || fail "CSP header differs"
grep -iqxF "strict-transport-security: max-age=31536000; includeSubDomains" <<<"$headers" || fail "HSTS header"
grep -q '<div id="root">' "$tmp/index.html" || fail "/ is not the SPA"
curl_ "$url/vault/anything" | cmp -s - "$tmp/index.html" || fail "SPA fallback"
pg_port=$(c port postgres 5432 2>/dev/null || true)
[[ ! "$pg_port" =~ :[1-9][0-9]*$ ]] || fail "postgres publishes a port ($pg_port)"

step "seed"
invite=$(c run --rm -T server node dist/cli.js create-admin | tail -n 1)
export NODE_EXTRA_CA_CERTS="$tmp/root.crt"
smoke seed "$url" "$invite" "$tmp/smoke.json"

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
reqs=$(requests)
[ "$(grep -cx 'GET /hc' <<<"$reqs")" = 3 ] || fail "expected 3 success pings"

step "a failed backup is reported and keeps the rotation window"
if c exec -T -e BACKUP_REMOTE=missing-remote:x backup pm-backup backup 2>/dev/null; then
  fail "a backup to a missing remote succeeded"
fi
reqs=$(requests)
grep -qx 'POST /hc/fail' <<<"$reqs" || fail "no failure ping"
[ "$(archives daily)" = 2 ] || fail "a failed backup changed the daily tier"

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
chmod 600 "$tmp/other.key"
if "$deploy/restore.sh" --env-only "$tmp/$archive" "$tmp/other.key" 2>/dev/null; then
  fail "restore accepted the wrong identity"
fi
[ ! -e "$tmp/.env.restored" ] || fail "a failed restore left .env.restored"

step "declined restore"
if echo nope | "$deploy/restore.sh" "$tmp/$archive" "$tmp/age.key" 2>/dev/null; then
  fail "restore went ahead without RESTORE"
fi
health=$(curl_ "$url/api/v1/health")
grep -q '"ok"' <<<"$health" || fail "a declined restore stopped the server"

step "destroy and restore"
c down -v
"$deploy/restore.sh" --env-only "$tmp/$archive" "$tmp/age.key"
cmp -s "$tmp/.env.restored" "$env_file" || fail ".env.restored differs from the original .env"
"$deploy/restore.sh" --yes "$tmp/$archive" "$tmp/age.key"
c up -d --wait
wait_ca

step "decrypt after restore"
smoke verify "$url" "$tmp/smoke.json"

echo "roundtrip: ok"
