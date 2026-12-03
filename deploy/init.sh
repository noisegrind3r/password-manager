#!/bin/sh
# Creates the instance's .env with fresh secrets. Usage: init.sh [path] (default: .env next to
# this script). Refuses to overwrite: losing TOTP_ENCRYPTION_KEY breaks every user's TOTP.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
target=${1:-$here/.env}
if [ -e "$target" ]; then
  echo "init: $target already exists; refusing to overwrite it" >&2
  exit 1
fi
umask 077
pg=$(openssl rand -hex 32)
secret=$(openssl rand -base64 32)
totp=$(openssl rand -base64 32)
sed -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$pg|" \
    -e "s|^SERVER_SECRET=.*|SERVER_SECRET=$secret|" \
    -e "s|^TOTP_ENCRYPTION_KEY=.*|TOTP_ENCRYPTION_KEY=$totp|" \
    "$here/.env.example" > "$target"
# 640 with group 10001: the backup container runs as uid/gid 10001 and reads the bind-mounted
# .env through its group (Linux applies the host file mode to the mount)
# .env.example is copied under umask 077, so the file stays 600 until the group is right: a
# failed chgrp must not open the secrets to the operator's own primary group
if chgrp 10001 "$target" 2>/dev/null; then
  chmod 640 "$target"
else
  abs="$(cd "$(dirname "$target")" && pwd)/$(basename "$target")"
  echo "init: could not give $abs to group 10001; run: sudo chgrp 10001 $abs && sudo chmod 640 $abs" >&2
fi
cat >&2 <<EOT
init: created $target with fresh secrets.
Now set PM_DOMAIN, ACME_EMAIL, AGE_RECIPIENT and BACKUP_REMOTE in it.
Keep a copy of this file together with the offline age identity.
EOT
