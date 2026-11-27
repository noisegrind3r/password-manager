import type { DeviceType } from "@pm/api";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { authChallenges } from "../db/schema";
import { hashToken, randomToken } from "../security/crypto";

export const CHALLENGE_TTL_MS = 5 * 60_000;
export const MAX_CHALLENGE_ATTEMPTS = 5;

export type AuthChallenge = typeof authChallenges.$inferSelect;

export async function createChallenge(
  db: Db,
  input: {
    kind: "login" | "reauth";
    userId: string;
    sessionId?: string;
    device?: { name: string; type: DeviceType };
    webauthnChallenge: string | null;
  },
  now: Date,
): Promise<string> {
  const token = randomToken();
  await db.insert(authChallenges).values({
    kind: input.kind,
    userId: input.userId,
    sessionId: input.sessionId ?? null,
    tokenHash: hashToken(token),
    webauthnChallenge: input.webauthnChallenge,
    deviceName: input.device?.name ?? null,
    deviceType: input.device?.type ?? null,
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
    createdAt: now,
  });
  return token;
}

/** Atomically spends one attempt. Returns null for unknown, expired or exhausted challenges. */
export async function takeChallengeAttempt(
  db: Db,
  token: string,
  kind: "login" | "reauth",
  now: Date,
): Promise<AuthChallenge | null> {
  const [row] = await db
    .update(authChallenges)
    .set({ attempts: sql`${authChallenges.attempts} + 1` })
    .where(
      and(
        eq(authChallenges.tokenHash, hashToken(token)),
        eq(authChallenges.kind, kind),
        gt(authChallenges.expiresAt, now),
        lt(authChallenges.attempts, MAX_CHALLENGE_ATTEMPTS),
      ),
    )
    .returning();
  return row ?? null;
}

/** Returns false when another request already consumed the challenge. */
export async function deleteChallenge(db: Db, id: string): Promise<boolean> {
  const deleted = await db
    .delete(authChallenges)
    .where(eq(authChallenges.id, id))
    .returning({ id: authChallenges.id });
  return deleted.length > 0;
}

/** One pending WebAuthn registration per user; a new one replaces the old. */
export async function setRegistrationChallenge(
  db: Db,
  userId: string,
  challenge: string,
  now: Date,
): Promise<void> {
  await db
    .delete(authChallenges)
    .where(and(eq(authChallenges.userId, userId), eq(authChallenges.kind, "webauthn_register")));
  await db.insert(authChallenges).values({
    kind: "webauthn_register",
    userId,
    webauthnChallenge: challenge,
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
    createdAt: now,
  });
}

/** Single use: the pending registration is deleted when taken. */
export async function takeRegistrationChallenge(
  db: Db,
  userId: string,
  now: Date,
): Promise<string | null> {
  const [row] = await db
    .delete(authChallenges)
    .where(
      and(
        eq(authChallenges.userId, userId),
        eq(authChallenges.kind, "webauthn_register"),
        gt(authChallenges.expiresAt, now),
      ),
    )
    .returning({ challenge: authChallenges.webauthnChallenge });
  return row?.challenge ?? null;
}
