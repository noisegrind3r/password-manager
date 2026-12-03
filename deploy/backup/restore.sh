#!/bin/sh
# Usage: restore.sh env|db <archive> <identity>
#   <identity> is a file path, or - to read the age identity from stdin (the host's key file
#   stays mode 600 and never has to be readable by uid 10001)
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
[ "$identity" = - ] || [ -r "$identity" ] || die "restore: cannot read the identity file $identity"
work=$(mktemp -d /work/restore.XXXXXX)
side=
cleanup() {
  rm -rf "$work"
  [ -z "$side" ] || q postgres -c "drop database if exists \"$side\" with (force)" >/dev/null 2>&1 ||
    log "restore: could not drop $side"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
if [ "$identity" = - ]; then
  # read stdin once into the tmpfs; every age call below uses this copy
  (umask 077 && cat >"$work/identity") || die "restore: cannot read the identity from stdin"
  [ -s "$work/identity" ] || die "restore: no identity on stdin"
  identity="$work/identity"
fi
age -d -i "$identity" -o "$work/backup.tar" "$archive" ||
  die "restore: could not decrypt the archive: wrong identity, or a damaged archive"
tar -C "$work" -xf "$work/backup.tar" manifest.json db.dump env ||
  die "restore: the archive is not a pm backup"
[ "$(jq -r .format "$work/manifest.json")" = 1 ] || die "restore: unsupported manifest format"
case $mode in
  env) cat "$work/env" ;;
  db)
    require_env PGHOST PGUSER PGPASSWORD PGDATABASE
    # restore into a side database and swap only after it checks out
    side="${PGDATABASE}_restore"
    q postgres -c "drop database if exists \"$side\" with (force)" >/dev/null ||
      die "restore: cannot clear $side; the live database was not changed"
    q postgres -c "create database \"$side\"" >/dev/null ||
      die "restore: cannot create $side; the live database was not changed"
    pg_restore --no-owner --exit-on-error -d "$side" "$work/db.dump" ||
      die "restore: pg_restore failed; the live database was not changed"
    compare_state "$side" "$work/manifest.json" "restore (the live database was not changed)"
    q postgres -c "drop database if exists \"$PGDATABASE\" with (force)" >/dev/null ||
      die "restore: cannot drop the live database; it may be unchanged, check before retrying"
    kept=$side
    side= # the live database is gone: from here the side copy must survive a failure
    q postgres -c "alter database \"$kept\" rename to \"$PGDATABASE\"" >/dev/null ||
      die "restore: the swap failed after the live database was dropped; the restored copy is in $kept"
    side=
    log "restore: database restored from the backup of $(jq -r .createdAt "$work/manifest.json")"
    ;;
  *) die "usage: restore.sh env|db <archive> <identity>" ;;
esac
