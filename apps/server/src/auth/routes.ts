import {
  DEFAULT_KDF_PARAMS,
  DEFAULT_USER_SETTINGS,
  PreloginRequest,
  type PreloginResponse,
  RegisterRequest,
  type RegisterResponse,
} from "@pm/api";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { Ctx } from "../context";
import { invites, users } from "../db/schema";
import { errors } from "../http/errors";
import { AUTH_RATE_LIMIT } from "../http/rate-limit";
import { parse } from "../http/validate";
import { fakeKdfSalt, hashAuthKey, hashToken } from "../security/crypto";

const limited = { config: { rateLimit: AUTH_RATE_LIMIT } };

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
}
