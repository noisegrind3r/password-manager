import { z } from "zod";

export type TotpSetupResponse = { secret: string; otpauthUri: string };

export const TotpConfirmRequest = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

/** Recovery codes are returned only when the first second factor is enabled. */
export type TwoFactorEnabledResponse = { recoveryCodes: string[] | null };
export type RecoveryCodesResponse = { recoveryCodes: string[] };

export const WebauthnVerifyRequest = z.object({
  name: z.string().trim().min(1).max(100),
  attestation: z.record(z.string(), z.unknown()),
});
