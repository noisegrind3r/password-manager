import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import type { Config } from "./config";
import type { Ctx } from "./context";
import type { Db } from "./db/client";
import { installErrorHandler } from "./http/errors";
import { AUTH_RATE_LIMIT } from "./http/rate-limit";
import { routes } from "./routes";
import { initServerCrypto } from "./security/crypto";
import { FailureLimiter } from "./security/failure-limiter";
import { createWebauthnService } from "./security/webauthn";

export type AppDeps = {
  db: Db;
  config: Config;
  now?: () => Date;
  logger?: boolean;
  authRateLimit?: { max: number; timeWindow: string };
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  await initServerCrypto();
  const app = Fastify({
    logger:
      deps.logger === false
        ? false
        : {
            redact: {
              paths: ["req.headers.authorization", "req.headers.cookie"],
              censor: "[redacted]",
            },
          },
    bodyLimit: 1024 * 1024,
    trustProxy: deps.config.trustProxy,
  });
  const ctx: Ctx = {
    db: deps.db,
    config: deps.config,
    now: deps.now ?? (() => new Date()),
    limiter: new FailureLimiter(),
    webauthn: createWebauthnService(deps.config.webauthn),
    authRateLimit: deps.authRateLimit ?? AUTH_RATE_LIMIT,
  };
  installErrorHandler(app);
  app.decorateRequest("auth", null);
  await app.register(rateLimit, { global: false });
  await app.register((api) => routes(api, ctx), { prefix: "/api/v1" });
  return app;
}
