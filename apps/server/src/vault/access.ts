import type { FastifyRequest } from "fastify";
import { hasTwoFactor, twoFactorStatus } from "../auth/second-factor";
import { getAuth } from "../auth/sessions";
import type { Ctx } from "../context";
import { errors } from "../http/errors";
import { getInstanceSettings } from "../settings";

/** When the administrator requires 2FA, vault and admin stay closed until a factor is set up. */
export function requireTwoFactorPolicy(ctx: Ctx) {
  return async (req: FastifyRequest): Promise<void> => {
    const settings = await getInstanceSettings(ctx.db);
    if (!settings.require2fa) return;
    if (!hasTwoFactor(await twoFactorStatus(ctx.db, getAuth(req).userId))) {
      throw errors.twoFactorSetupRequired();
    }
  };
}
