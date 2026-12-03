# shellcheck shell=sh
# Helpers shared by the backup scripts. Logs go to stderr; stdout carries data only.

log() { printf '%s pm-backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() {
  log "$*"
  exit 1
}

require_env() {
  for name in "$@"; do
    eval "value=\${$name:-}"
    # shellcheck disable=SC2154 # assigned by eval
    [ -n "$value" ] || die "config: $name is not set"
  done
}

# The instance's .env, bind-mounted read-only. On Linux the host file mode applies: uid 10001
# reads it through group 10001 (mode 640), see docs/operations/install.md.
require_config_env() {
  [ -r /config/.env ] || die "config: /config/.env is not readable by uid $(id -u); on the host run" \
    "'sudo chgrp 10001 deploy/.env && sudo chmod 640 deploy/.env' (or the file PM_ENV_FILE names)"
}

# psql against database $1: unaligned, tuples only, no psqlrc, stop on the first error.
q() {
  db=$1
  shift
  psql -X -q -v ON_ERROR_STOP=1 -At -d "$db" "$@"
}

# The comparable state of database $1: schema version and exact row counts of every public table.
db_state() {
  db=$1
  # busybox ash does not carry set -e into $(...): every step must be checked by hand
  migrations=$(q "$db" -c 'select count(*) from drizzle.__drizzle_migrations') || return 1
  last_hash=$(q "$db" -c 'select hash from drizzle.__drizzle_migrations order by id desc limit 1') || return 1
  tables=$(q "$db" -c "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1") || return 1
  counts='{}'
  for table in $tables; do
    n=$(q "$db" -c "select count(*) from public.\"$table\"") || return 1
    counts=$(printf '%s' "$counts" | jq -c --arg t "$table" --argjson n "$n" '. + {($t): $n}') || return 1
  done
  jq -cn --argjson m "$migrations" --arg h "$last_hash" --argjson c "$counts" \
    '{schema: {migrations: $m, lastHash: $h}, counts: $c}'
}

# Fails (naming every difference) unless database $1 matches the manifest $2. $3 names the step.
compare_state() {
  expected=$(jq -cS '{schema, counts}' "$2")
  actual=$(db_state "$1") || die "$3: cannot read the database state"
  actual=$(printf '%s' "$actual" | jq -cS .) || die "$3: cannot read the database state"
  [ "$expected" = "$actual" ] && return 0
  differences=$(jq -rn --argjson e "$expected" --argjson a "$actual" '
    [ (($e.counts + $a.counts) | keys[]) as $t
      | select($e.counts[$t] != $a.counts[$t])
      | "\($t): expected \($e.counts[$t]), got \($a.counts[$t])" ]
    + (if $e.schema != $a.schema then ["schema: expected \($e.schema | tojson), got \($a.schema | tojson)"] else [] end)
    | join("; ")')
  die "$3: restored database differs from the manifest: $differences"
}

# ping ok | ping fail <logfile>. Never fails the caller.
ping() {
  [ -n "${BACKUP_PING_URL:-}" ] || return 0
  if [ "$1" = ok ]; then
    curl -fsS -m 10 --retry 3 -o /dev/null "$BACKUP_PING_URL" || log "ping: the success ping failed"
  else
    tail -n 100 "$2" | curl -fsS -m 10 --retry 3 -o /dev/null --data-binary @- "$BACKUP_PING_URL/fail" ||
      log "ping: the failure ping failed"
  fi
  return 0
}
