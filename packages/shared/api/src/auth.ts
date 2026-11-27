import { z } from "zod";
import { DeviceName, DeviceType, Email, KdfParams, Key32, KeyBlob, Salt16 } from "./common";

export const PreloginRequest = z.object({ email: Email });
export type PreloginResponse = { kdfSalt: string; kdfParams: KdfParams };

export const RegisterRequest = z.object({
  email: Email,
  kdfSalt: Salt16,
  kdfParams: KdfParams,
  authKey: Key32,
  protectedUserKey: KeyBlob,
  publicKey: Key32,
  encryptedPrivateKey: KeyBlob,
  inviteToken: z.string().min(1).max(200),
});
export type RegisterRequest = z.input<typeof RegisterRequest>;
export type RegisterResponse = { userId: string };

export const LoginRequest = z.object({
  email: Email,
  authKey: Key32,
  deviceName: DeviceName,
  deviceType: DeviceType,
});
export type LoginRequest = z.input<typeof LoginRequest>;

export const TWO_FACTOR_METHODS = ["totp", "webauthn", "recovery"] as const;
export type TwoFactorMethod = (typeof TWO_FACTOR_METHODS)[number];

export type AccountKeys = {
  protectedUserKey: string;
  encryptedPrivateKey: string;
  publicKey: string;
};
export type LoginSuccess = {
  status: "ok";
  userId: string;
  sessionToken: string;
  accountKeys: AccountKeys;
};
export type TwoFactorChallenge = {
  status: "two_factor_required";
  challengeToken: string;
  methods: TwoFactorMethod[];
  /** PublicKeyCredentialRequestOptionsJSON when "webauthn" is offered. */
  webauthnOptions?: unknown;
};
export type LoginResponse = LoginSuccess | TwoFactorChallenge;

const ChallengeToken = z.string().min(1).max(200);
export const TwoFactorRequest = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("totp"),
    challengeToken: ChallengeToken,
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/),
  }),
  z.object({
    method: z.literal("recovery"),
    challengeToken: ChallengeToken,
    code: z.string().trim().min(1).max(64),
  }),
  z.object({
    method: z.literal("webauthn"),
    challengeToken: ChallengeToken,
    assertion: z.record(z.string(), z.unknown()),
  }),
]);
export type TwoFactorRequest = z.output<typeof TwoFactorRequest>;

export const ReauthRequest = z.object({ authKey: Key32 });
export type ReauthResponse = { status: "ok" } | TwoFactorChallenge;
