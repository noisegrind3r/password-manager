import type { FastifyInstance } from "fastify";
import { accountRoutes } from "./account/routes";
import { adminRoutes } from "./admin/routes";
import { privateAuthRoutes, publicAuthRoutes } from "./auth/routes";
import { authenticate } from "./auth/sessions";
import type { Ctx } from "./context";
import { twoFactorRoutes } from "./twofactor/routes";
import { requireTwoFactorPolicy } from "./vault/access";
import { vaultRoutes } from "./vault/routes";

export async function routes(api: FastifyInstance, ctx: Ctx): Promise<void> {
  api.get("/health", async () => ({ status: "ok" }));
  publicAuthRoutes(api, ctx);
  await api.register(async (authed) => {
    authed.addHook("onRequest", authenticate(ctx));
    privateAuthRoutes(authed, ctx);
    accountRoutes(authed, ctx);
    twoFactorRoutes(authed, ctx);
    await authed.register(async (vault) => {
      vault.addHook("onRequest", requireTwoFactorPolicy(ctx));
      vaultRoutes(vault, ctx);
    });
    await authed.register(async (admin) => adminRoutes(admin, ctx));
  });
}
