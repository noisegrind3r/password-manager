import { z } from "zod";
import {
  type DeviceType,
  KdfParams,
  Key32,
  KeyBlob,
  type Role,
  Salt16,
  type SecurityEventType,
  type UserSettings,
} from "./common";

export type WebauthnCredentialInfo = {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
};

export type TwoFactorStatus = {
  totp: boolean;
  webauthn: WebauthnCredentialInfo[];
  recoveryCodesRemaining: number;
};

export type AccountResponse = {
  userId: string;
  email: string;
  role: Role;
  settings: UserSettings;
  twoFactor: TwoFactorStatus;
};

export const ChangePasswordRequest = z.object({
  kdfSalt: Salt16,
  kdfParams: KdfParams,
  authKey: Key32,
  protectedUserKey: KeyBlob,
});
export type ChangePasswordRequest = z.input<typeof ChangePasswordRequest>;

export type SessionInfo = {
  id: string;
  deviceName: string;
  deviceType: DeviceType;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
};

export type SecurityEventInfo = {
  type: SecurityEventType;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
};

export const EventsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
