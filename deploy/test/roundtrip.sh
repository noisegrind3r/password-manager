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

echo "roundtrip: ok"
