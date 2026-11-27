import {
  type AccountResponse,
  ChangePasswordRequest,
  EventsQuery,
  IdParams,
  type SecurityEventInfo,
  type SessionInfo,
  UserSettings,
} from "@pm/api";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { twoFactorStatus } from "../auth/second-factor";
import { assertRecentReauth, getAuth, revokeOtherSessions } from "../auth/sessions";
import type { Ctx } from "../context";
import { authChallenges, securityEvents, sessions, users } from "../db/schema";
import { logEvent, requestMeta } from "../events";
import { errors } from "../http/errors";
import { parse } from "../http/validate";
import { hashAuthKey } from "../security/crypto";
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

  app.get("/account/settings", async (req): Promise<UserSettings> => {
    return (await requireUser(ctx.db, getAuth(req).userId)).settings;
  });

  app.put("/account/settings", async (req): Promise<UserSettings> => {
    const settings = parse(UserSettings, req.body);
    await ctx.db
      .update(users)
      .set({ settings, updatedAt: ctx.now() })
      .where(eq(users.id, getAuth(req).userId));
    return settings;
  });

  app.put("/account/password", async (req, reply) => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    const body = parse(ChangePasswordRequest, req.body);
    const authHash = hashAuthKey(body.authKey);
    await ctx.db.transaction(async (tx) => {
      await tx
        .update(users)
        .set({
          kdfSalt: body.kdfSalt,
          kdfParams: body.kdfParams,
          authHash,
          protectedUserKey: body.protectedUserKey,
          updatedAt: now,
        })
        .where(eq(users.id, auth.userId));
      await revokeOtherSessions(tx, auth.userId, auth.sessionId);
      await tx.delete(authChallenges).where(eq(authChallenges.userId, auth.userId));
    });
    await logEvent(ctx.db, now, auth.userId, "password_changed", requestMeta(req));
    return reply.status(204).send();
  });

  app.delete("/account", async (req, reply) => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    await ctx.db.transaction(async (tx) => {
      if (auth.role === "admin") {
        const admins = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.role, "admin"), isNull(users.disabledAt)))
          .for("update");
        if (admins.length <= 1) {
          throw errors.conflict("The last administrator cannot delete their account");
        }
      }
      await tx.delete(users).where(eq(users.id, auth.userId));
    });
    await logEvent(ctx.db, now, null, "account_deleted", requestMeta(req));
    return reply.status(204).send();
  });

  app.get("/account/sessions", async (req): Promise<SessionInfo[]> => {
    const auth = getAuth(req);
    const rows = await ctx.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, auth.userId), gt(sessions.expiresAt, ctx.now())))
      .orderBy(desc(sessions.lastUsedAt));
    return rows.map((s) => ({
      id: s.id,
      deviceName: s.deviceName,
      deviceType: s.deviceType,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: s.lastUsedAt.toISOString(),
      current: s.id === auth.sessionId,
    }));
  });

  app.delete("/account/sessions/:id", async (req, reply) => {
    const auth = getAuth(req);
    const { id } = parse(IdParams, req.params);
    const deleted = await ctx.db
      .delete(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, auth.userId)))
      .returning({ id: sessions.id });
    if (deleted.length === 0) throw errors.notFound();
    await logEvent(ctx.db, ctx.now(), auth.userId, "session_revoked", requestMeta(req));
    return reply.status(204).send();
  });

  app.get("/account/events", async (req): Promise<SecurityEventInfo[]> => {
    const { limit } = parse(EventsQuery, req.query);
    const rows = await ctx.db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.userId, getAuth(req).userId))
      .orderBy(desc(securityEvents.createdAt))
      .limit(limit);
    return rows.map((e) => ({
      type: e.type,
      ip: e.ip,
      userAgent: e.userAgent,
      createdAt: e.createdAt.toISOString(),
    }));
  });

  /** Exports are produced on the client; this gate enforces re-authentication and logs it. */
  app.post("/account/export-auth", async (req, reply) => {
    const now = ctx.now();
    const auth = assertRecentReauth(req, now);
    await logEvent(ctx.db, now, auth.userId, "export", requestMeta(req));
    return reply.status(204).send();
  });
}
