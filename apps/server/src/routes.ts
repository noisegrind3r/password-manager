import type { FastifyInstance } from "fastify";
import { publicAuthRoutes } from "./auth/routes";
import type { Ctx } from "./context";

export async function routes(api: FastifyInstance, ctx: Ctx): Promise<void> {
  api.get("/health", async () => ({ status: "ok" }));
  publicAuthRoutes(api, ctx);
}
