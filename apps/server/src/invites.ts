import type { Role } from "@pm/api";
import type { Db } from "./db/client";
import { invites } from "./db/schema";
import { hashToken, randomToken } from "./security/crypto";

export type InviteInput = {
  role: Role;
  email: string | null;
  createdBy: string | null;
  expiresInHours: number;
};

/** Returns the stored invite and the raw token, which is shown once and never stored. */
export async function createInvite(db: Db, input: InviteInput, now: Date) {
  const token = randomToken();
  const [invite] = await db
    .insert(invites)
    .values({
      tokenHash: hashToken(token),
      role: input.role,
      email: input.email,
      createdBy: input.createdBy,
      expiresAt: new Date(now.getTime() + input.expiresInHours * 3_600_000),
      createdAt: now,
    })
    .returning();
  if (!invite) throw new Error("failed to create invite");
  return { invite, token };
}
