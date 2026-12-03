#!/bin/sh
# Usage: restore.sh env|db <archive> <identity>
#   env  prints the archived .env on stdout
#   db   replaces database $PGDATABASE with the archived dump and checks it against the manifest
set -eu
# shellcheck disable=SC1091
. "$(dirname "$0")/lib.sh"
[ $# -eq 3 ] || die "usage: restore.sh env|db <archive> <identity>"
mode=$1
archive=$2
identity=$3
[ -r "$archive" ] || die "restore: cannot read $archive"
[ -r "$identity" ] || die "restore: cannot read $identity"
work=$(mktemp -d /work/restore.XXXXXX)
trap 'rm -rf "$work"' EXIT
age -d -i "$identity" -o "$work/backup.tar" "$archive" ||
  die "restore: age could not decrypt the archive (wrong identity?)"
tar -C "$work" -xf "$work/backup.tar" manifest.json db.dump env ||
  die "restore: the archive is not a pm backup"
[ "$(jq -r .format "$work/manifest.json")" = 1 ] || die "restore: unsupported manifest format"
case $mode in
  env) cat "$work/env" ;;
  db)
    require_env PGHOST PGUSER PGPASSWORD PGDATABASE
    q postgres -c "drop database if exists \"$PGDATABASE\" with (force)" >/dev/null
    q postgres -c "create database \"$PGDATABASE\"" >/dev/null
    pg_restore --no-owner --exit-on-error -d "$PGDATABASE" "$work/db.dump" ||
      die "restore: pg_restore failed"
    compare_state "$PGDATABASE" "$work/manifest.json" restore
    log "restore: database restored from the backup of $(jq -r .createdAt "$work/manifest.json")"
    ;;
  *) die "usage: restore.sh env|db <archive> <identity>" ;;
esac
