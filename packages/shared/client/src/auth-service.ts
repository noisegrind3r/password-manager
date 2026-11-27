import type { DeviceType, ReauthResponse, RegisterResponse, TwoFactorMethod } from "@pm/api";
import { createAccount, deriveLoginKeys, rewrapUserKey, wipe } from "@pm/crypto";
import type { ApiClient } from "./api-client";
import type { TokenStore } from "./token-store";

export type Device = { name: string; type: DeviceType };

export type TwoFactorSubmission =
  | { method: "totp"; code: string }
  | { method: "recovery"; code: string }
  | { method: "webauthn"; assertion: Record<string, unknown> };

/**
 * `encKey` unlocks the account; the caller owns it and must wipe it.
 * `sessionToken` is not stored: the caller adopts it (TokenStore) or logs it out.
 */
export type LoginResult =
  | { status: "ok"; encKey: Uint8Array; sessionToken: string }
  | {
      status: "two_factor_required";
      encKey: Uint8Array;
      challengeToken: string;
      methods: TwoFactorMethod[];
      webauthnOptions?: unknown;
    };

/**
 * Stateless. Login and 2FA return the session token instead of storing it; logout clears the
 * TokenStore only if it still holds the token that was logged out. Never stores the password.
 */
export class AuthService {
  constructor(
    private readonly api: ApiClient,
    private readonly tokens: TokenStore,
  ) {}

  async register(email: string, password: string, inviteToken: string): Promise<RegisterResponse> {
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
        return { status: "ok", encKey, sessionToken: response.sessionToken };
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

  /** Returns the new session token; like login(), it is not stored. */
  async completeTwoFactor(
    challengeToken: string,
    submission: TwoFactorSubmission,
  ): Promise<string> {
    const response = await this.api.twoFactor({ challengeToken, ...submission });
    return response.sessionToken;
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

  /**
   * Revokes `token` (the stored one by default), best effort. The stored token is cleared only if
   * it is still that token, so a sign-in made meanwhile (e.g. in another tab) survives.
   */
  async logout(token: string | null = this.tokens.get()): Promise<void> {
    try {
      if (token) await this.api.logoutToken(token);
    } catch {
      // best effort: the local token is dropped regardless
    } finally {
      if (this.tokens.get() === token) this.tokens.set(null);
    }
  }

  private async deriveKeys(email: string, password: string) {
    const pre = await this.api.prelogin(email);
    return deriveLoginKeys(password, pre.kdfSalt, pre.kdfParams);
  }
}
