#!/bin/sh
# One run: dump, verify (Sundays or on request), encrypt, upload, rotate.
# Usage: backup.sh backup|verify. verify stops after the check and uploads nothing.
set -eu
here=$(dirname "$0")
# shellcheck disable=SC1091
. "$here/lib.sh"
mode=${1:-backup}
require_env PGHOST PGUSER PGPASSWORD PGDATABASE
[ "$mode" = verify ] || require_env AGE_RECIPIENT BACKUP_REMOTE

exec 9>/tmp/pm-backup.lock
flock -n 9 || die "lock: another backup is already running"

dow=${PM_BACKUP_DOW:-$(date -u +%u)}
dom=${PM_BACKUP_DOM:-$(date -u +%d)}
work=$(mktemp -d /work/run.XXXXXX)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' INT TERM HUP

# Dumps with row counts taken before and after; a write in between means retry once.
STATE=
attempt=1
while :; do
  before=$(db_state "$PGDATABASE") || die "dump: cannot read the database state"
  pg_dump -Fc -f "$work/db.dump" "$PGDATABASE" || die "dump: pg_dump failed"
  after=$(db_state "$PGDATABASE") || die "dump: cannot read the database state"
  if [ "$before" = "$after" ]; then
    STATE=$before
    break
  fi
  [ "$attempt" -lt 2 ] || die "dump: the database changed during the dump twice"
  log "dump: the database changed during the dump; retrying"
  attempt=2
done
now=$(date -u +%Y%m%dT%H%M%SZ)
printf '%s' "$STATE" | jq -c --arg at "$now" '{format: 1, createdAt: $at} + .' >"$work/manifest.json"

if [ "$mode" = verify ] || [ "$dow" = 7 ]; then
  "$here/verify.sh" "$work/db.dump" "$work/manifest.json"
fi
if [ "$mode" = verify ]; then exit 0; fi

require_config_env
cp /config/.env "$work/env"
name="pm-$now.tar.age"
tar -C "$work" -cf "$work/backup.tar" manifest.json db.dump env || die "archive: tar failed"
age -r "$AGE_RECIPIENT" -o "$work/$name" "$work/backup.tar" || die "encrypt: age failed"
size=$(wc -c <"$work/$name" | tr -d ' ')

upload() {
  dest="$BACKUP_REMOTE/$1"
  rclone copyto "$work/$name" "$dest/$name.partial" || die "upload: $1: rclone copyto failed"
  remote=$(rclone lsjson "$dest/$name.partial" | jq '.[0].Size // -1')
  [ "$remote" = "$size" ] || die "upload: $1: size mismatch (remote $remote, local $size)"
  rclone moveto "$dest/$name.partial" "$dest/$name" || die "upload: $1: rclone moveto failed"
  log "upload: $1/$name ($size bytes)"
}

prune() {
  tier=$1
  keep=$2
  case $keep in '' | *[!0-9]* | 0) die "config: keep count for $tier must be a positive integer" ;; esac
  dest="$BACKUP_REMOTE/$tier"
  rclone delete --max-depth 1 --include '*.partial' "$dest" || log "prune: $tier: could not delete partial uploads"
  # listed first, not piped: a failed listing must fail the run and delete nothing.
  # Exit 3 is rclone's "directory not found": a tier that has no archive yet.
  if listing=$(rclone lsf --files-only --max-depth 1 --include 'pm-*.tar.age' "$dest"); then
    :
  elif [ $? -eq 3 ]; then
    listing=
  else
    die "prune: cannot list $tier"
  fi
  old=$(printf '%s\n' "$listing" | sort -r | tail -n +"$((keep + 1))")
  for file in $old; do
    rclone deletefile "$dest/$file" || die "prune: $tier: could not delete $file"
    log "prune: deleted $tier/$file"
  done
}

upload daily
[ "$dow" != 7 ] || upload weekly
[ "$dom" != 01 ] || upload monthly
prune daily "${BACKUP_KEEP_DAILY:-7}"
prune weekly "${BACKUP_KEEP_WEEKLY:-4}"
prune monthly "${BACKUP_KEEP_MONTHLY:-6}"
log "backup: $name done"
