# Build context: repository root.
FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@pm/server..." \
 && pnpm --filter @pm/server build

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src/apps/server/dist ./dist
COPY --from=build /src/apps/server/drizzle ./drizzle
USER node
EXPOSE 8080
CMD ["node", "dist/main.js"]
