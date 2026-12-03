# Build context: repository root.
FROM node:24-alpine AS web
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@pm/web..." \
 && pnpm --filter @pm/web build

FROM caddy:2-alpine
RUN addgroup -S -g 10002 caddy \
 && adduser -S -D -H -u 10002 -G caddy caddy \
 && mkdir -p /data /config \
 && chown caddy:caddy /data /config
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=web /src/apps/web/dist /srv
USER caddy
