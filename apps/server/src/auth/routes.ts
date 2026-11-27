import {
  type AccountKeys,
  DEFAULT_KDF_PARAMS,
  DEFAULT_USER_SETTINGS,
  type DeviceType,
  LoginRequest,
  type LoginResponse,
  type LoginSuccess,
  PreloginRequest,
  type PreloginResponse,
  RegisterRequest,
  type RegisterResponse,
} from "@pm/api";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context";
import { invites, sessions, type User, users } from "../db/schema";
import { logEvent, type RequestMeta, requestMeta } from "../events";
import { errors } from "../http/errors";
import { AUTH_RATE_LIMIT } from "../http/rate-limit";
import { parse } from "../http/validate";
import {
  burnVerification,
  fakeKdfSalt,
  hashAuthKey,
  hashToken,
  verifyAuthKey,
} from "../security/crypto";
import { createSession, getAuth } from "./sessions";

const limited = { config: { rateLimit: AUTH_RATE_LIMIT } };
type Device = { name: string; type: DeviceType };

export function accountKeys(user: User): AccountKeys {
  return {
    protectedUserKey: user.protectedUserKey,
    encryptedPrivateKey: user.encryptedPrivateKey,
    publicKey: user.publicKey,
  };
}

/** Verifies the authKey with per-email failure limiting; unknown emails cost the same time. */
export async function checkAuthKey(
  ctx: Ctx,
  email: string,
  authKey: string,
  meta: RequestMeta,
): Promise<User> {
  const now = ctx.now();
  if (ctx.limiter.isBlocked(email, now)) throw errors.rateLimited();
  const user = await ctx.db.query.users.findFirst({ where: eq(users.email, email) });
  let valid = false;
  if (user) valid = verifyAuthKey(user.authHash, authKey);
  else burnVerification(authKey);
  if (!user || !valid) {
    ctx.limiter.recordFailure(email, now);
    if (user) await logEvent(ctx.db, now, user.id, "login_failed", meta);
    throw errors.invalidCredentials();
  }
  ctx.limiter.reset(email);
  return user;
}

export async function completeLogin(
  ctx: Ctx,
  user: User,
  device: Device,
  meta: RequestMeta,
): Promise<LoginSuccess> {
  const now = ctx.now();
  const sessionToken = await createSession(ctx.db, user.id, device, now);
  await logEvent(ctx.db, now, user.id, "login_success", meta);
  return { status: "ok", userId: user.id, sessionToken, accountKeys: accountKeys(user) };
}

export function publicAuthRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post("/auth/prelogin", limited, async (req): Promise<PreloginResponse> => {
    const { email } = parse(PreloginRequest, req.body);
    const user = await ctx.db.query.users.findFirst({
      where: eq(users.email, email),
      columns: { kdfSalt: true, kdfParams: true },
    });
    if (user) return { kdfSalt: user.kdfSalt, kdfParams: user.kdfParams };
    return { kdfSalt: fakeKdfSalt(ctx.config.serverSecret, email), kdfParams: DEFAULT_KDF_PARAMS };
  });

  app.post("/auth/register", limited, async (req, reply): Promise<RegisterResponse> => {
    const body = parse(RegisterRequest, req.body);
    const authHash = hashAuthKey(body.authKey);
    const now = ctx.now();
    const userId = await ctx.db.transaction(async (tx) => {
      const [invite] = await tx
        .update(invites)
        .set({ usedAt: now })
        .where(
          and(
            eq(invites.tokenHash, hashToken(body.inviteToken)),
            isNull(invites.usedAt),
            gt(invites.expiresAt, now),
          ),
        )
        .returning();
      if (!invite || (invite.email !== null && invite.email !== body.email)) {
        throw errors.invalidInvite();
      }
      const [user] = await tx
        .insert(users)
        .values({
          email: body.email,
          emailVerified: true,
          kdfSalt: body.kdfSalt,
          kdfParams: body.kdfParams,
          authHash,
          protectedUserKey: body.protectedUserKey,
          publicKey: body.publicKey,
          encryptedPrivateKey: body.encryptedPrivateKey,
          role: invite.role,
          settings: DEFAULT_USER_SETTINGS,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      if (!user) throw errors.conflict("Email is already registered");
      await tx.update(invites).set({ usedBy: user.id }).where(eq(invites.id, invite.id));
      return user.id;
    });
    reply.status(201);
    return { userId };
  });

  app.post("/auth/login", limited, async (req): Promise<LoginResponse> => {
    const body = parse(LoginRequest, req.body);
    const meta = requestMeta(req);
    const user = await checkAuthKey(ctx, body.email, body.authKey, meta);
    if (user.disabledAt) throw errors.accountDisabled();
    return completeLogin(ctx, user, { name: body.deviceName, type: body.deviceType }, meta);
  });
}

export function privateAuthRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.post("/auth/logout", async (req, reply) => {
    await ctx.db.delete(sessions).where(eq(sessions.id, getAuth(req).sessionId));
    return reply.status(204).send();
  });
}
