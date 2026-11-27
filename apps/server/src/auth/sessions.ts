import type { DeviceType, Role } from "@pm/api";
import { and, eq, ne } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import type { Ctx } from "../context";
import type { Db } from "../db/client";
import { sessions, users } from "../db/schema";
import { errors } from "../http/errors";
import { hashToken, randomToken } from "../security/crypto";

const DAY_MS = 86_400_000;
export const SESSION_IDLE_MS = 30 * DAY_MS;
export const SESSION_ABSOLUTE_MS = 90 * DAY_MS;
export const REAUTH_WINDOW_MS = 5 * 60_000;

export type AuthContext = {
  userId: string;
  sessionId: string;
  role: Role;
  reauthUntil: Date | null;
};

declare module "fastify" {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

function sessionExpiry(createdAt: Date, now: Date): Date {
  return new Date(
    Math.min(createdAt.getTime() + SESSION_ABSOLUTE_MS, now.getTime() + SESSION_IDLE_MS),
  );
}

/** A fresh login counts as a recent re-authentication. */
export async function createSession(
  db: Db,
  userId: string,
  device: { name: string; type: DeviceType },
  now: Date,
): Promise<string> {
  const token = randomToken();
  await db.insert(sessions).values({
    userId,
    tokenHash: hashToken(token),
    deviceName: device.name,
    deviceType: device.type,
    reauthUntil: new Date(now.getTime() + REAUTH_WINDOW_MS),
    createdAt: now,
    lastUsedAt: now,
    expiresAt: sessionExpiry(now, now),
  });
  return token;
}

export async function resolveSession(
  db: Db,
  token: string,
  now: Date,
): Promise<AuthContext | null> {
  const [row] = await db
    .select({ session: sessions, role: users.role, disabledAt: users.disabledAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, hashToken(token)))
    .limit(1);
  if (!row || row.disabledAt !== null || row.session.expiresAt <= now) return null;
  await db
    .update(sessions)
    .set({ lastUsedAt: now, expiresAt: sessionExpiry(row.session.createdAt, now) })
    .where(eq(sessions.id, row.session.id));
  return {
    userId: row.session.userId,
    sessionId: row.session.id,
    role: row.role,
    reauthUntil: row.session.reauthUntil,
  };
}

export function authenticate(ctx: Ctx) {
  return async (req: FastifyRequest): Promise<void> => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!token) throw errors.unauthorized();
    const auth = await resolveSession(ctx.db, token, ctx.now());
    if (!auth) throw errors.unauthorized();
    req.auth = auth;
  };
}

export function getAuth(req: FastifyRequest): AuthContext {
  if (!req.auth) throw errors.unauthorized();
  return req.auth;
}

export function assertRecentReauth(req: FastifyRequest, now: Date): AuthContext {
  const auth = getAuth(req);
  if (!auth.reauthUntil || auth.reauthUntil <= now) throw errors.reauthRequired();
  return auth;
}

export async function markReauthenticated(db: Db, sessionId: string, now: Date): Promise<void> {
  await db
    .update(sessions)
    .set({ reauthUntil: new Date(now.getTime() + REAUTH_WINDOW_MS) })
    .where(eq(sessions.id, sessionId));
}

export async function revokeOtherSessions(
  db: Db,
  userId: string,
  keepSessionId: string,
): Promise<void> {
  await db.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)));
}
