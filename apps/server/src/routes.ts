import type { FastifyInstance } from "fastify";
import { accountRoutes } from "./account/routes";
import { privateAuthRoutes, publicAuthRoutes } from "./auth/routes";
import { authenticate } from "./auth/sessions";
import type { Ctx } from "./context";

export async function routes(api: FastifyInstance, ctx: Ctx): Promise<void> {
  api.get("/health", async () => ({ status: "ok" }));
  publicAuthRoutes(api, ctx);
  await api.register(async (authed) => {
    authed.addHook("onRequest", authenticate(ctx));
    privateAuthRoutes(authed, ctx);
    accountRoutes(authed, ctx);
  });
}
