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
  ReauthRequest,
  type ReauthResponse,
  RegisterRequest,
  type RegisterResponse,
  type TwoFactorChallenge,
  TwoFactorRequest,
} from "@pm/api";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context";
import { invites, securityEvents, sessions, type User, users } from "../db/schema";
import { logEvent, type RequestMeta, requestMeta } from "../events";
import { errors } from "../http/errors";
import { parse } from "../http/validate";
import {
  burnVerification,
  fakeKdfSalt,
  hashAuthKey,
  hashToken,
  verifyAuthKey,
} from "../security/crypto";
import { requireUser } from "../users";
import {
  type AuthChallenge,
  createChallenge,
  deleteChallenge,
  takeChallengeAttempt,
} from "./challenges";
import { startSecondFactor, verifySecondFactor } from "./second-factor";
import { createSession, getAuth, markReauthenticated } from "./sessions";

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

const SECOND_FACTOR_FAILURE_WINDOW_MS = 15 * 60_000;
const MAX_SECOND_FACTOR_FAILURES = 10;

/**
 * Per-account throttle: failed second-factor attempts are counted across all challenges, so a
 * fresh password login cannot reset the budget.
 */
async function assertSecondFactorBudget(ctx: Ctx, userId: string, now: Date): Promise<void> {
  const since = new Date(now.getTime() - SECOND_FACTOR_FAILURE_WINDOW_MS);
  const [row] = await ctx.db
    .select({ failures: count() })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.userId, userId),
        eq(securityEvents.type, "2fa_failed"),
        gt(securityEvents.createdAt, since),
      ),
    );
  if ((row?.failures ?? 0) >= MAX_SECOND_FACTOR_FAILURES) throw errors.rateLimited();
}

/** Verifies the second factor for a challenge and consumes it exactly once. */
async function passSecondFactor(
  ctx: Ctx,
  challenge: AuthChallenge,
  body: TwoFactorRequest,
  meta: RequestMeta,
): Promise<void> {
  const now = ctx.now();
  await assertSecondFactorBudget(ctx, challenge.userId, now);
  const ok = await verifySecondFactor(ctx, challenge.userId, body, challenge.webauthnChallenge);
  if (!ok) {
    await logEvent(ctx.db, now, challenge.userId, "2fa_failed", meta);
    throw errors.invalidTwoFactor();
  }
  if (!(await deleteChallenge(ctx.db, challenge.id))) throw errors.invalidTwoFactor();
  if (body.method === "recovery") {
    await logEvent(ctx.db, now, challenge.userId, "recovery_used", meta);
  }
}

function challengeResponse(
  challengeToken: string,
  start: { methods: TwoFactorChallenge["methods"]; webauthnOptions?: unknown },
): TwoFactorChallenge {
  return {
    status: "two_factor_required",
    challengeToken,
    methods: start.methods,
    ...(start.webauthnOptions === undefined ? {} : { webauthnOptions: start.webauthnOptions }),
  };
}

export function publicAuthRoutes(app: FastifyInstance, ctx: Ctx): void {
  const limited = { config: { rateLimit: ctx.authRateLimit } };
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
    const device = { name: body.deviceName, type: body.deviceType };
    const start = await startSecondFactor(ctx, user.id);
    if (!start) return completeLogin(ctx, user, device, meta);
    const challengeToken = await createChallenge(
      ctx.db,
      { kind: "login", userId: user.id, device, webauthnChallenge: start.webauthnChallenge },
      ctx.now(),
    );
    return challengeResponse(challengeToken, start);
  });

  app.post("/auth/2fa", limited, async (req): Promise<LoginSuccess> => {
    const body = parse(TwoFactorRequest, req.body);
    const meta = requestMeta(req);
    const challenge = await takeChallengeAttempt(ctx.db, body.challengeToken, "login", ctx.now());
    if (!challenge) throw errors.invalidTwoFactor();
    const user = await ctx.db.query.users.findFirst({ where: eq(users.id, challenge.userId) });
    if (!user || user.disabledAt) throw errors.invalidTwoFactor();
    await passSecondFactor(ctx, challenge, body, meta);
    const device = {
      name: challenge.deviceName ?? "Unknown device",
      type: challenge.deviceType ?? "web",
    };
    return completeLogin(ctx, user, device, meta);
  });
}

export function privateAuthRoutes(app: FastifyInstance, ctx: Ctx): void {
  const limited = { config: { rateLimit: ctx.authRateLimit } };
  app.post("/auth/logout", async (req, reply) => {
    await ctx.db.delete(sessions).where(eq(sessions.id, getAuth(req).sessionId));
    return reply.status(204).send();
  });

  app.post("/account/reauth", limited, async (req): Promise<ReauthResponse> => {
    const auth = getAuth(req);
    const body = parse(ReauthRequest, req.body);
    const now = ctx.now();
    const current = await requireUser(ctx.db, auth.userId);
    const user = await checkAuthKey(ctx, current.email, body.authKey, requestMeta(req));
    const start = await startSecondFactor(ctx, user.id);
    if (!start) {
      await markReauthenticated(ctx.db, auth.sessionId, now);
      return { status: "ok" };
    }
    const challengeToken = await createChallenge(
      ctx.db,
      {
        kind: "reauth",
        userId: user.id,
        sessionId: auth.sessionId,
        webauthnChallenge: start.webauthnChallenge,
      },
      now,
    );
    return challengeResponse(challengeToken, start);
  });

  app.post("/account/reauth/2fa", limited, async (req): Promise<{ status: "ok" }> => {
    const auth = getAuth(req);
    const body = parse(TwoFactorRequest, req.body);
    const challenge = await takeChallengeAttempt(ctx.db, body.challengeToken, "reauth", ctx.now());
    if (!challenge || challenge.sessionId !== auth.sessionId) throw errors.invalidTwoFactor();
    await passSecondFactor(ctx, challenge, body, requestMeta(req));
    await markReauthenticated(ctx.db, auth.sessionId, ctx.now());
    return { status: "ok" };
  });
}
