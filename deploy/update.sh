#!/bin/sh
# Updates the instance: pull, build, back up, migrate, restart. A failed backup stops the update
# before the migrations. Usage: update.sh [--no-pull]   (overrides: PM_COMPOSE)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
compose=${PM_COMPOSE:-docker compose -f $here/docker-compose.yml}
pull=1
[ "${1:-}" != --no-pull ] || pull=0

[ "$pull" = 0 ] || git -C "$here/.." pull --ff-only
# shellcheck disable=SC2086 # compose is a command line on purpose
$compose build
# shellcheck disable=SC2086
$compose up -d --wait postgres
# shellcheck disable=SC2086
$compose run --rm -T backup backup
# shellcheck disable=SC2086
$compose run --rm -T server node dist/cli.js migrate
# shellcheck disable=SC2086
$compose up -d --wait
docker image prune -f >/dev/null
echo "update: done" >&2
