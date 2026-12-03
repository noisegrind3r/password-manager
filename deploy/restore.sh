#!/bin/sh
# Restores an encrypted backup. Run from anywhere; see docs/operations/restore.md.
# Usage: restore.sh [--env-only] [--yes] <archive> <age-identity>
#   --env-only  only write the archived .env to .env.restored (a fresh VPS has no .env yet)
#   --yes       do not ask before replacing the database
# Overrides: PM_ENV_FILE (default deploy/.env), PM_COMPOSE (default: docker compose -f deploy/docker-compose.yml)
set -eu
export MSYS_NO_PATHCONV=1
here=$(cd "$(dirname "$0")" && { pwd -W 2>/dev/null || pwd; }) # a Windows path under Git Bash, so docker finds it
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
