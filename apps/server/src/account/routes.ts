import type { AccountResponse } from "@pm/api";
import type { FastifyInstance } from "fastify";
import { twoFactorStatus } from "../auth/second-factor";
import { getAuth } from "../auth/sessions";
import type { Ctx } from "../context";
import { requireUser } from "../users";

export function accountRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.get("/account", async (req): Promise<AccountResponse> => {
    const user = await requireUser(ctx.db, getAuth(req).userId);
    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      settings: user.settings,
      twoFactor: await twoFactorStatus(ctx.db, user.id),
    };
  });
}
