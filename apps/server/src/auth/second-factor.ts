import type { TwoFactorMethod, TwoFactorRequest, TwoFactorStatus } from "@pm/api";
import { and, count, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Ctx } from "../context";
import type { Db } from "../db/client";
import { recoveryCodes, totpSecrets, webauthnCredentials } from "../db/schema";
import { errors } from "../http/errors";
import { openSecret } from "../security/crypto";
import { generateRecoveryCodes, hashRecoveryCode } from "../security/recovery";
import { verifyTotp } from "../security/totp";
import { getInstanceSettings } from "../settings";

export async function twoFactorStatus(db: Db, userId: string): Promise<TwoFactorStatus> {
  const totp = await db.query.totpSecrets.findFirst({
    where: and(eq(totpSecrets.userId, userId), isNotNull(totpSecrets.enabledAt)),
    columns: { userId: true },
  });
  const credentials = await db
    .select({
      id: webauthnCredentials.id,
      name: webauthnCredentials.name,
      createdAt: webauthnCredentials.createdAt,
      lastUsedAt: webauthnCredentials.lastUsedAt,
    })
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.userId, userId))
    .orderBy(webauthnCredentials.createdAt);
  const [codes] = await db
    .select({ remaining: count() })
    .from(recoveryCodes)
    .where(and(eq(recoveryCodes.userId, userId), isNull(recoveryCodes.usedAt)));
  return {
    totp: totp !== undefined,
    webauthn: credentials.map((c) => ({
      id: c.id,
      name: c.name,
      createdAt: c.createdAt.toISOString(),
      lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
    })),
    recoveryCodesRemaining: codes?.remaining ?? 0,
  };
}

export function hasTwoFactor(status: TwoFactorStatus): boolean {
  return status.totp || status.webauthn.length > 0;
}

export type SecondFactorStart = {
  methods: TwoFactorMethod[];
  webauthnChallenge: string | null;
  webauthnOptions?: unknown;
};

/** Null when the user has no second factor and can be logged in directly. */
export async function startSecondFactor(
  ctx: Ctx,
  userId: string,
): Promise<SecondFactorStart | null> {
  const status = await twoFactorStatus(ctx.db, userId);
  if (!hasTwoFactor(status)) return null;
  const methods: TwoFactorMethod[] = [];
  let webauthnChallenge: string | null = null;
  let webauthnOptions: unknown;
  if (status.totp) methods.push("totp");
  if (status.webauthn.length > 0) {
    const credentials = await ctx.db
      .select()
      .from(webauthnCredentials)
      .where(eq(webauthnCredentials.userId, userId));
    const options = await ctx.webauthn.authenticationOptions(credentials);
    webauthnChallenge = options.challenge;
    webauthnOptions = options;
    methods.push("webauthn");
  }
  if (status.recoveryCodesRemaining > 0) methods.push("recovery");
  return { methods, webauthnChallenge, webauthnOptions };
}

export async function verifySecondFactor(
  ctx: Ctx,
  userId: string,
  request: TwoFactorRequest,
  webauthnChallenge: string | null,
): Promise<boolean> {
  const now = ctx.now();
  switch (request.method) {
    case "totp": {
      const row = await ctx.db.query.totpSecrets.findFirst({
        where: and(eq(totpSecrets.userId, userId), isNotNull(totpSecrets.enabledAt)),
      });
      if (!row) return false;
      const secret = openSecret(ctx.config.totpKey, row.encryptedSecret);
      const step = verifyTotp(secret, request.code, now.getTime(), row.lastUsedStep);
      if (step === null) return false;
      // Conditional update: a concurrent request with the same code loses the race.
      const updated = await ctx.db
        .update(totpSecrets)
        .set({ lastUsedStep: step })
        .where(
          and(
            eq(totpSecrets.userId, userId),
            or(isNull(totpSecrets.lastUsedStep), lt(totpSecrets.lastUsedStep, step)),
          ),
        )
        .returning({ userId: totpSecrets.userId });
      return updated.length > 0;
    }
    case "recovery": {
      const used = await ctx.db
        .update(recoveryCodes)
        .set({ usedAt: now })
        .where(
          and(
            eq(recoveryCodes.userId, userId),
            eq(recoveryCodes.codeHash, hashRecoveryCode(request.code)),
            isNull(recoveryCodes.usedAt),
          ),
        )
        .returning({ id: recoveryCodes.id });
      return used.length > 0;
    }
    case "webauthn": {
      const credentialId = request.assertion.id;
      if (!webauthnChallenge || typeof credentialId !== "string") return false;
      const row = await ctx.db.query.webauthnCredentials.findFirst({
        where: and(
          eq(webauthnCredentials.userId, userId),
          eq(webauthnCredentials.credentialId, credentialId),
        ),
      });
      if (!row) return false;
      const newCounter = await ctx.webauthn.verifyAuthentication(
        request.assertion,
        webauthnChallenge,
        row,
      );
      if (newCounter === null) return false;
      // Conditional update: a concurrent assertion that read the same counter loses the race.
      const updated = await ctx.db
        .update(webauthnCredentials)
        .set({ signCount: newCounter, lastUsedAt: now })
        .where(
          and(eq(webauthnCredentials.id, row.id), eq(webauthnCredentials.signCount, row.signCount)),
        )
        .returning({ id: webauthnCredentials.id });
      return updated.length > 0;
    }
  }
}

async function insertRecoveryCodes(db: Db, userId: string): Promise<string[]> {
  const codes = generateRecoveryCodes();
  await db
    .insert(recoveryCodes)
    .values(codes.map((code) => ({ userId, codeHash: hashRecoveryCode(code) })));
  return codes;
}

/** Creates recovery codes when the user has never had any; returns them, or null. */
export async function ensureRecoveryCodes(db: Db, userId: string): Promise<string[] | null> {
  const [existing] = await db
    .select({ total: count() })
    .from(recoveryCodes)
    .where(eq(recoveryCodes.userId, userId));
  if ((existing?.total ?? 0) > 0) return null;
  return insertRecoveryCodes(db, userId);
}

export async function replaceRecoveryCodes(db: Db, userId: string): Promise<string[]> {
  return db.transaction(async (tx) => {
    await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
    return insertRecoveryCodes(tx, userId);
  });
}

/** Refuses to remove the last factor while the administrator requires 2FA. */
export async function assertCanRemoveFactor(
  ctx: Ctx,
  userId: string,
  removing: { totp: true } | { webauthnId: string },
): Promise<void> {
  const status = await twoFactorStatus(ctx.db, userId);
  const totpLeft = status.totp && !("totp" in removing);
  const webauthnLeft = status.webauthn.filter(
    (c) => !("webauthnId" in removing) || c.id !== removing.webauthnId,
  ).length;
  if (totpLeft || webauthnLeft > 0) return;
  const settings = await getInstanceSettings(ctx.db);
  if (settings.require2fa) {
    throw errors.conflict("The administrator requires two-factor authentication");
  }
}

/** Recovery codes are meaningless without a second factor. */
export async function dropRecoveryCodesIfUnprotected(db: Db, userId: string): Promise<void> {
  if (!hasTwoFactor(await twoFactorStatus(db, userId))) {
    await db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId));
  }
}
