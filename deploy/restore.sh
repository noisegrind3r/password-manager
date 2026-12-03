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
# checked here: an unreadable key must not be reported as a wrong identity
[ -r "$2" ] || die "cannot read the identity file $2"
identity=$2

# The key reaches the container on stdin and is never widened on disk. The archive (ciphertext
# only) is copied into a world-readable staging directory, because uid 10001 in the container
# cannot read the operator's own files or directories on Linux.
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
trap 'exit 1' INT TERM HUP
chmod 0755 "$stage"
cp "$1" "$stage/archive.tar.age"
chmod 0644 "$stage/archive.tar.age"
# docker needs a host path it can mount; Git Bash's pwd -W gives the Windows form
stage_dir=$(cd "$stage" && { pwd -W 2>/dev/null || pwd; })
archive=/in/archive.tar.age

umask 077
# Writes the archived .env to $restored only if the command succeeded (a pipeline would hide
# a failed decryption behind an empty file).
save_env() {
  partial="$restored.partial"
  if ! "$@" >"$partial"; then
    rm -f "$partial"
    die "could not decrypt the archive: wrong identity, or a damaged archive; nothing was changed"
  fi
  mv "$partial" "$restored"
  # the backup container (uid 10001) reads .env through group 10001 once this file becomes .env
  # stays 600 (umask 077) unless the group change works: never readable by the operator's group
  if chgrp 10001 "$restored" 2>/dev/null; then
    chmod 640 "$restored"
  else
    abs="$(cd "$(dirname "$restored")" && pwd)/$(basename "$restored")"
    echo "restore: run 'sudo chgrp 10001 $abs && sudo chmod 640 $abs' so the backup container can read it as .env" >&2
  fi
}

if [ "$env_only" = 1 ]; then
  docker build -q -t pm-backup-restore "$here/backup" >/dev/null
  # hardened like the compose service: the plaintext dump and .env stay in tmpfs
  save_env docker run --rm -i --read-only --cap-drop ALL --security-opt no-new-privileges \
    --tmpfs /tmp --tmpfs /work:uid=10001,gid=10001,mode=0700 \
    -v "$stage_dir:/in:ro" pm-backup-restore restore-env "$archive" - <"$identity"
  echo "restore: wrote $restored; review it and rename it to .env" >&2
  exit 0
fi

if [ "$yes" != 1 ]; then
  printf 'This replaces the database with the backup. Type RESTORE to continue: ' >&2
  read -r answer || answer=
  [ "$answer" = RESTORE ] || die "cancelled; nothing was changed"
fi

run_backup() {
  # -T: no TTY; stdin stays attached and carries the identity
  # shellcheck disable=SC2086 # compose is a command line on purpose
  $compose run --rm -T -v "$stage_dir:/in:ro" backup "$@"
}

# decrypt first: a wrong identity must fail before the server is stopped
save_env run_backup restore-env "$archive" - <"$identity"
# shellcheck disable=SC2086
$compose stop server
# shellcheck disable=SC2086
$compose up -d --wait postgres
run_backup restore "$archive" - <"$identity"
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
