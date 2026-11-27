import type { FastifyInstance } from "fastify";
import type { Ctx } from "./context";

export async function routes(api: FastifyInstance, _ctx: Ctx): Promise<void> {
  api.get("/health", async () => ({ status: "ok" }));
}
