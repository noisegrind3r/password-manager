import { z } from "zod";

/** Argon2id parameters. `m` is memory in KiB. The minimum equals the default on purpose. */
export const KdfParams = z.object({
  m: z.int().min(65536).max(1_048_576),
  t: z.int().min(3).max(20),
  p: z.literal(1),
});
export type KdfParams = z.infer<typeof KdfParams>;
export const DEFAULT_KDF_PARAMS: KdfParams = { m: 65536, t: 3, p: 1 };

/** Emails are compared and stored trimmed and lowercased. */
export const Email = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** Standard padded base64 whose decoded size is at most ~maxBytes (rounded up to a base64 quantum). */
export function base64Blob(maxBytes: number) {
  return z
    .base64()
    .min(4)
    .max(Math.ceil(maxBytes / 3) * 4);
}

/** Standard padded base64 that decodes to exactly `bytes` bytes. */
export function base64Bytes(bytes: number) {
  const padding = (3 - (bytes % 3)) % 3;
  return z
    .base64()
    .length(Math.ceil(bytes / 3) * 4)
    .refine((s) => (s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0) === padding, {
      message: `must decode to exactly ${bytes} bytes`,
    });
}

export const Key32 = base64Bytes(32);
export const Salt16 = base64Bytes(16);
/** A small encrypted blob such as a wrapped key. */
export const KeyBlob = base64Blob(256);

export const DeviceType = z.enum(["web", "extension", "mobile"]);
export type DeviceType = z.infer<typeof DeviceType>;
export const DeviceName = z.string().trim().min(1).max(100);

export const Id = z.uuid();
export const IdParams = z.object({ id: Id });

export type Role = "user" | "admin";

export const UserSettings = z.object({
  defaultUriMatch: z.enum(["domain", "host"]),
  lockTimeoutMinutes: z.int().min(1).max(1440),
});
export type UserSettings = z.infer<typeof UserSettings>;
export const DEFAULT_USER_SETTINGS: UserSettings = {
  defaultUriMatch: "domain",
  lockTimeoutMinutes: 15,
};

export const SECURITY_EVENT_TYPES = [
  "login_success",
  "login_failed",
  "2fa_failed",
  "password_changed",
  "2fa_enabled",
  "2fa_disabled",
  "recovery_used",
  "recovery_regenerated",
  "session_revoked",
  "export",
  "import",
  "account_deleted",
] as const;
export type SecurityEventType = (typeof SECURITY_EVENT_TYPES)[number];
