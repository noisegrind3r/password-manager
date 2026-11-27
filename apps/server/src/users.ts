import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { type User, users } from "./db/schema";
import { errors } from "./http/errors";

export async function requireUser(db: Db, userId: string): Promise<User> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw errors.unauthorized();
  return user;
}
