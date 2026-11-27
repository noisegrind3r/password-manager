import {
  type AdminUser,
  type CreatedInvite,
  CreateInviteRequest,
  IdParams,
  InstanceSettings,
  type InviteInfo,
} from "@pm/api";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { assertRecentReauth, getAuth } from "../auth/sessions";
import type { Ctx } from "../context";
import {
  instanceSettings,
  invites,
  sessions,
  totpSecrets,
  users,
  webauthnCredentials,
} from "../db/schema";
import { logEvent, requestMeta } from "../events";
import { errors } from "../http/errors";
import { parse } from "../http/validate";
import { createInvite } from "../invites";
import { getInstanceSettings } from "../settings";
import { requireTwoFactorPolicy } from "../vault/access";

function toInviteInfo(row: typeof invites.$inferSelect): InviteInfo {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    expiresAt: row.expiresAt.toISOString(),
    usedAt: row.usedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function adminRoutes(app: FastifyInstance, ctx: Ctx): void {
  app.addHook("onRequest", async (req) => {
    if (getAuth(req).role !== "admin") throw errors.forbidden();
  });
  app.addHook("onRequest", requireTwoFactorPolicy(ctx));

  /**
   * Runs `change` for the target user. The active admin rows are locked first, so two admins
   * removing each other at the same time are serialized and cannot leave zero active admins.
   */
  async function changeUser(
    id: string,
    change: (tx: Parameters<Parameters<typeof ctx.db.transaction>[0]>[0]) => Promise<void>,
  ): Promise<void> {
    await ctx.db.transaction(async (tx) => {
      const admins = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, "admin"), isNull(users.disabledAt)))
        .for("update");
      const [target] = await tx.select({ id: users.id }).from(users).where(eq(users.id, id));
      if (!target) throw errors.notFound();
      if (admins.length <= 1 && admins.some((a) => a.id === id)) {
        throw errors.conflict("At least one active administrator must remain");
      }
      await change(tx);
    });
  }

  app.get("/admin/invites", async (): Promise<InviteInfo[]> => {
    const rows = await ctx.db.select().from(invites).orderBy(desc(invites.createdAt));
    return rows.map(toInviteInfo);
  });

  app.post("/admin/invites", async (req, reply) => {
    const body = parse(CreateInviteRequest, req.body ?? {});
    if (body.role === "admin") assertRecentReauth(req, ctx.now());
    const { invite, token } = await createInvite(
      ctx.db,
      {
        role: body.role,
        email: body.email ?? null,
        createdBy: getAuth(req).userId,
        expiresInHours: body.expiresInHours,
      },
      ctx.now(),
    );
    const response: CreatedInvite = { ...toInviteInfo(invite), token };
    return reply.status(201).send(response);
  });

  app.delete("/admin/invites/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const deleted = await ctx.db
      .delete(invites)
      .where(and(eq(invites.id, id), isNull(invites.usedAt)))
      .returning({ id: invites.id });
    if (deleted.length === 0) throw errors.notFound();
    return reply.status(204).send();
  });

  app.get("/admin/users", async (): Promise<AdminUser[]> => {
    const rows = await ctx.db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
        disabledAt: users.disabledAt,
        totpEnabled: sql<boolean>`exists(select 1 from ${totpSecrets} where ${totpSecrets.userId} = "users"."id" and ${totpSecrets.enabledAt} is not null)`,
        webauthnCount: sql<number>`(select count(*)::int from ${webauthnCredentials} where ${webauthnCredentials.userId} = "users"."id")`,
        lastActiveAt:
          sql<Date | null>`(select max(${sessions.lastUsedAt}) from ${sessions} where ${sessions.userId} = "users"."id")`.mapWith(
            sessions.lastUsedAt,
          ),
      })
      .from(users)
      .orderBy(users.createdAt);
    return rows.map((u) => ({
      id: u.id,
      email: u.email,
      role: u.role,
      createdAt: u.createdAt.toISOString(),
      disabledAt: u.disabledAt?.toISOString() ?? null,
      twoFactorEnabled: u.totpEnabled || u.webauthnCount > 0,
      lastActiveAt: u.lastActiveAt?.toISOString() ?? null,
    }));
  });

  app.post("/admin/users/:id/disable", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    assertRecentReauth(req, ctx.now());
    if (id === getAuth(req).userId) throw errors.conflict("You cannot disable your own account");
    await changeUser(id, async (tx) => {
      await tx.update(users).set({ disabledAt: ctx.now() }).where(eq(users.id, id));
      await tx.delete(sessions).where(eq(sessions.userId, id));
    });
    return reply.status(204).send();
  });

  app.post("/admin/users/:id/enable", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const updated = await ctx.db
      .update(users)
      .set({ disabledAt: null })
      .where(eq(users.id, id))
      .returning({ id: users.id });
    if (updated.length === 0) throw errors.notFound();
    return reply.status(204).send();
  });

  app.delete("/admin/users/:id", async (req, reply) => {
    const { id } = parse(IdParams, req.params);
    const now = ctx.now();
    assertRecentReauth(req, now);
    if (id === getAuth(req).userId) {
      throw errors.conflict("Delete your own account from the account settings");
    }
    await changeUser(id, async (tx) => {
      await tx.delete(users).where(eq(users.id, id));
    });
    await logEvent(ctx.db, now, null, "account_deleted", requestMeta(req));
    return reply.status(204).send();
  });

  app.get("/admin/settings", async (): Promise<InstanceSettings> => {
    const s = await getInstanceSettings(ctx.db);
    return { registrationMode: s.registrationMode, require2fa: s.require2fa };
  });

  app.put("/admin/settings", async (req): Promise<InstanceSettings> => {
    assertRecentReauth(req, ctx.now());
    const body = parse(InstanceSettings, req.body);
    if (body.registrationMode === "open") {
      throw errors.validation(
        "Open registration requires e-mail delivery, which this version does not provide",
      );
    }
    await getInstanceSettings(ctx.db);
    await ctx.db
      .update(instanceSettings)
      .set({ registrationMode: body.registrationMode, require2fa: body.require2fa })
      .where(eq(instanceSettings.id, 1));
    return body;
  });
}
