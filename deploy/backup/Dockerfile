FROM alpine:3.22
RUN apk add --no-cache postgresql17-client age rclone supercronic curl jq tar \
 && addgroup -S -g 10001 backup \
 && adduser -S -D -H -u 10001 -G backup backup \
 && mkdir -p /work /backups \
 && chown backup:backup /work /backups
COPY lib.sh backup.sh verify.sh restore.sh /usr/local/lib/pm-backup/
COPY pm-backup /usr/local/bin/pm-backup
RUN chmod 0755 /usr/local/lib/pm-backup/*.sh /usr/local/bin/pm-backup
# read-only root: rclone and friends keep their state in the tmpfs
ENV HOME=/tmp XDG_CACHE_HOME=/tmp/.cache
USER backup
ENTRYPOINT ["pm-backup"]
CMD ["cron"]
