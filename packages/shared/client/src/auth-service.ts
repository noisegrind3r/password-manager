import type { DeviceType, ReauthResponse, RegisterResponse, TwoFactorMethod } from "@pm/api";
import { createAccount, deriveLoginKeys, rewrapUserKey, wipe } from "@pm/crypto";
import type { ApiClient } from "./api-client";
import type { TokenStore } from "./token-store";

export type Device = { name: string; type: DeviceType };

export type TwoFactorSubmission =
  | { method: "totp"; code: string }
  | { method: "recovery"; code: string }
  | { method: "webauthn"; assertion: Record<string, unknown> };

/** `encKey` unlocks the account; the caller owns it and must wipe it. */
export type LoginResult =
  | { status: "ok"; encKey: Uint8Array }
  | {
      status: "two_factor_required";
      encKey: Uint8Array;
      challengeToken: string;
      methods: TwoFactorMethod[];
      webauthnOptions?: unknown;
    };

/** Stateless apart from the session token kept in the TokenStore. Never stores the password. */
export class AuthService {
  constructor(
    private readonly api: ApiClient,
    private readonly tokens: TokenStore,
  ) {}

  register(email: string, password: string, inviteToken: string): Promise<RegisterResponse> {
    const { material, keys } = createAccount(password);
    wipe(keys.userKey);
    wipe(keys.privateKey);
    return this.api.register({ email, ...material, inviteToken });
  }

  async login(email: string, password: string, device: Device): Promise<LoginResult> {
    const { encKey, authKey } = await this.deriveKeys(email, password);
    try {
      const response = await this.api.login({
        email,
        authKey,
        deviceName: device.name,
        deviceType: device.type,
      });
      if (response.status === "ok") {
        this.tokens.set(response.sessionToken);
        return { status: "ok", encKey };
      }
      return {
        status: "two_factor_required",
        encKey,
        challengeToken: response.challengeToken,
        methods: response.methods,
        ...(response.webauthnOptions === undefined
          ? {}
          : { webauthnOptions: response.webauthnOptions }),
      };
    } catch (error) {
      wipe(encKey);
      throw error;
    }
  }

  async completeTwoFactor(challengeToken: string, submission: TwoFactorSubmission): Promise<void> {
    const response = await this.api.twoFactor({ challengeToken, ...submission });
    this.tokens.set(response.sessionToken);
  }

  async reauth(email: string, password: string): Promise<ReauthResponse> {
    const { encKey, authKey } = await this.deriveKeys(email, password);
    wipe(encKey);
    return this.api.reauth(authKey);
  }

  reauthTwoFactor(challengeToken: string, submission: TwoFactorSubmission) {
    return this.api.reauthTwoFactor({ challengeToken, ...submission });
  }

  /** Re-wraps the existing userKey; items are untouched. Returns the new protectedUserKey. */
  async changePassword(newPassword: string, userKey: Uint8Array): Promise<string> {
    const rewrapped = rewrapUserKey(newPassword, userKey);
    await this.api.changePassword(rewrapped);
    return rewrapped.protectedUserKey;
  }

  async logout(): Promise<void> {
    try {
      if (this.tokens.get()) await this.api.logout();
    } catch {
      // best effort: the local token is dropped regardless
    } finally {
      this.tokens.set(null);
    }
  }

  private async deriveKeys(email: string, password: string) {
    const pre = await this.api.prelogin(email);
    return deriveLoginKeys(password, pre.kdfSalt, pre.kdfParams);
  }
}
