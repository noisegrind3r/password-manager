import type { TwoFactorStatus } from "@pm/api";
import { and, count, eq, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { recoveryCodes, totpSecrets, webauthnCredentials } from "../db/schema";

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
