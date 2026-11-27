import type { SecurityEventType } from "@pm/api";
import type { FastifyRequest } from "fastify";
import type { Db } from "./db/client";
import { securityEvents } from "./db/schema";

export type RequestMeta = { ip: string | null; userAgent: string | null };

export function requestMeta(req: FastifyRequest): RequestMeta {
  return { ip: req.ip ?? null, userAgent: req.headers["user-agent"]?.slice(0, 300) ?? null };
}

export async function logEvent(
  db: Db,
  now: Date,
  userId: string | null,
  type: SecurityEventType,
  meta: RequestMeta,
): Promise<void> {
  await db
    .insert(securityEvents)
    .values({ userId, type, ip: meta.ip, userAgent: meta.userAgent, createdAt: now });
}
