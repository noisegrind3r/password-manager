import {
  IdParams,
  type RecoveryCodesResponse,
  TotpConfirmRequest,
  type TotpSetupResponse,
  type TwoFactorEnabledResponse,
  WebauthnVerifyRequest,
} from "@pm/api";
import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { setRegistrationChallenge, takeRegistrationChallenge } from "../auth/challenges";
import {
  assertCanRemoveFactor,
  dropRecoveryCodesIfUnprotected,
  ensureRecoveryCodes,
  hasTwoFactor,
  replaceRecoveryCodes,
  twoFactorStatus,
} from "../auth/second-factor";
import { assertRecentReauth } from "../auth/sessions";
import type { Ctx } from "../context";
import { totpSecrets, webauthnCredentials } from "../db/schema";
import { logEvent, requestMeta } from "../events";
import { errors } from "../http/errors";
import { parse } from "../http/validate";
import { openSecret, sealSecret } from "../security/crypto";
import { generateTotpSecret, otpauthUri, verifyTotp } from "../security/totp";
import { requireUser } from "../users";

export function twoFactorRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post("/2fa/totp/setup", async (req): Promise<TotpSetupResponse> => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    const existing = await ctx.db.query.totpSecrets.findFirst({
      where: eq(totpSecrets.userId, auth.userId),
    });
    if (existing?.enabledAt) throw errors.conflict("TOTP is already enabled");
    const user = await requireUser(ctx.db, auth.userId);
    const secret = generateTotpSecret();
    const encryptedSecret = sealSecret(ctx.config.totpKey, secret);
    const written = await ctx.db
      .insert(totpSecrets)
      .values({ userId: user.id, encryptedSecret, createdAt: now })
      .onConflictDoUpdate({
        target: totpSecrets.userId,
        set: { encryptedSecret, lastUsedStep: null, createdAt: now },
        setWhere: isNull(totpSecrets.enabledAt),
      })
      .returning({ userId: totpSecrets.userId });
    if (written.length === 0) throw errors.conflict("TOTP is already enabled");
    return { secret, otpauthUri: otpauthUri(secret, user.email, ctx.config.webauthn.rpName) };
  });

  app.post("/2fa/totp/confirm", async (req): Promise<TwoFactorEnabledResponse> => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    const { code } = parse(TotpConfirmRequest, req.body);
    const pending = await ctx.db.query.totpSecrets.findFirst({
      where: and(eq(totpSecrets.userId, auth.userId), isNull(totpSecrets.enabledAt)),
    });
    if (!pending) throw errors.conflict("There is no pending TOTP setup");
    const secret = openSecret(ctx.config.totpKey, pending.encryptedSecret);
    const step = verifyTotp(secret, code, now.getTime(), null);
    if (step === null) {
      await logEvent(ctx.db, now, auth.userId, "2fa_failed", requestMeta(req));
      throw errors.invalidTwoFactor();
    }
    const recoveryCodes = await ctx.db.transaction(async (tx) => {
      const enabled = await tx
        .update(totpSecrets)
        .set({ enabledAt: now, lastUsedStep: step })
        .where(
          and(
            eq(totpSecrets.userId, auth.userId),
            isNull(totpSecrets.enabledAt),
            eq(totpSecrets.encryptedSecret, pending.encryptedSecret),
          ),
        )
        .returning({ userId: totpSecrets.userId });
      if (enabled.length === 0) {
        throw errors.conflict("TOTP setup changed or was already confirmed");
      }
      return ensureRecoveryCodes(tx, auth.userId);
    });
    await logEvent(ctx.db, now, auth.userId, "2fa_enabled", requestMeta(req));
    return { recoveryCodes };
  });

  app.delete("/2fa/totp", async (req, reply) => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    await assertCanRemoveFactor(ctx, auth.userId, { totp: true });
    const deleted = await ctx.db
      .delete(totpSecrets)
      .where(eq(totpSecrets.userId, auth.userId))
      .returning({ userId: totpSecrets.userId });
    if (deleted.length === 0) throw errors.notFound();
    await dropRecoveryCodesIfUnprotected(ctx.db, auth.userId);
    await logEvent(ctx.db, now, auth.userId, "2fa_disabled", requestMeta(req));
    return reply.status(204).send();
  });

  app.post("/2fa/recovery/regenerate", async (req): Promise<RecoveryCodesResponse> => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    if (!hasTwoFactor(await twoFactorStatus(ctx.db, auth.userId))) {
      throw errors.conflict("Enable a second factor first");
    }
    const recoveryCodes = await replaceRecoveryCodes(ctx.db, auth.userId);
    await logEvent(ctx.db, now, auth.userId, "recovery_regenerated", requestMeta(req));
    return { recoveryCodes };
  });

  app.post("/2fa/webauthn/options", async (req) => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    const user = await requireUser(ctx.db, auth.userId);
    const existing = await ctx.db
      .select()
      .from(webauthnCredentials)
      .where(eq(webauthnCredentials.userId, user.id));
    const options = await ctx.webauthn.registrationOptions(user, existing);
    await setRegistrationChallenge(ctx.db, user.id, options.challenge, now);
    return options;
  });

  app.post("/2fa/webauthn/verify", async (req): Promise<TwoFactorEnabledResponse> => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    const body = parse(WebauthnVerifyRequest, req.body);
    const challenge = await takeRegistrationChallenge(ctx.db, auth.userId, now);
    if (!challenge) throw errors.invalidTwoFactor();
    const credential = await ctx.webauthn.verifyRegistration(body.attestation, challenge);
    if (!credential) throw errors.invalidTwoFactor();
    const recoveryCodes = await ctx.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(webauthnCredentials)
        .values({ userId: auth.userId, ...credential, name: body.name, createdAt: now })
        .onConflictDoNothing({ target: webauthnCredentials.credentialId })
        .returning({ id: webauthnCredentials.id });
      if (inserted.length === 0) throw errors.conflict("This authenticator is already registered");
      return ensureRecoveryCodes(tx, auth.userId);
    });
    await logEvent(ctx.db, now, auth.userId, "2fa_enabled", requestMeta(req));
    return { recoveryCodes };
  });

  app.delete("/2fa/webauthn/:id", async (req, reply) => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    const { id } = parse(IdParams, req.params);
    await assertCanRemoveFactor(ctx, auth.userId, { webauthnId: id });
    const deleted = await ctx.db
      .delete(webauthnCredentials)
      .where(and(eq(webauthnCredentials.id, id), eq(webauthnCredentials.userId, auth.userId)))
      .returning({ id: webauthnCredentials.id });
    if (deleted.length === 0) throw errors.notFound();
    await dropRecoveryCodesIfUnprotected(ctx.db, auth.userId);
    await logEvent(ctx.db, now, auth.userId, "2fa_disabled", requestMeta(req));
    return reply.status(204).send();
  });
}
