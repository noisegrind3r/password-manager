import { z } from "zod";
import { Email, type Role } from "./common";

export const CreateInviteRequest = z.object({
  email: Email.optional(),
  role: z.enum(["user", "admin"]).default("user"),
  expiresInHours: z.int().min(1).max(720).default(168),
});

export type InviteInfo = {
  id: string;
  email: string | null;
  role: Role;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
};
/** The raw token is returned once, at creation. */
export type CreatedInvite = InviteInfo & { token: string };

export type AdminUser = {
  id: string;
  email: string;
  role: Role;
  createdAt: string;
  disabledAt: string | null;
  twoFactorEnabled: boolean;
  lastActiveAt: string | null;
};

export const InstanceSettings = z.object({
  registrationMode: z.enum(["invite", "open"]),
  require2fa: z.boolean(),
});
export type InstanceSettings = z.infer<typeof InstanceSettings>;
