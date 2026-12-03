#!/bin/sh
# Restores a dump into a scratch database and compares it with the manifest.
# Usage: verify.sh <db.dump> <manifest.json>
set -eu
# shellcheck disable=SC1091
. "$(dirname "$0")/lib.sh"
dump=$1
manifest=$2
scratch="pm_verify_$(date -u +%Y%m%d%H%M%S)_$$"
cleanup() {
  q postgres -c "drop database if exists \"$scratch\" with (force)" >/dev/null 2>&1 ||
    log "verify: could not drop $scratch"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
q postgres -c "create database \"$scratch\"" >/dev/null || die "verify: create database failed"
pg_restore --no-owner --exit-on-error -d "$scratch" "$dump" || die "verify: pg_restore failed"
compare_state "$scratch" "$manifest" verify
log "verify: the restored copy matches the manifest"
