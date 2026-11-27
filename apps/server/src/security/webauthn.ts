import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import type { Config } from "../config";

/** Matches the webauthn_credentials row, so rows can be passed directly. */
export type StoredCredential = {
  credentialId: string;
  publicKey: string;
  signCount: number;
  transports: string[];
};

export type WebauthnService = ReturnType<typeof createWebauthnService>;

/**
 * userVerification is "preferred": security keys without a PIN are accepted (the master
 * password is the knowledge factor), so verification does not require the UV flag.
 */
export function createWebauthnService(cfg: Config["webauthn"]) {
  return {
    registrationOptions(
      user: { id: string; email: string },
      existing: StoredCredential[],
    ): Promise<PublicKeyCredentialCreationOptionsJSON> {
      return generateRegistrationOptions({
        rpName: cfg.rpName,
        rpID: cfg.rpId,
        userName: user.email,
        userID: new TextEncoder().encode(user.id),
        attestationType: "none",
        excludeCredentials: existing.map((c) => ({ id: c.credentialId, transports: c.transports })),
        authenticatorSelection: { residentKey: "discouraged", userVerification: "preferred" },
      });
    },

    async verifyRegistration(
      response: unknown,
      expectedChallenge: string,
    ): Promise<StoredCredential | null> {
      try {
        const result = await verifyRegistrationResponse({
          response: response as RegistrationResponseJSON,
          expectedChallenge,
          expectedOrigin: cfg.origin,
          expectedRPID: cfg.rpId,
          requireUserVerification: false,
        });
        if (!result.verified) return null;
        const { credential } = result.registrationInfo;
        return {
          credentialId: credential.id,
          publicKey: Buffer.from(credential.publicKey).toString("base64url"),
          signCount: credential.counter,
          transports: credential.transports ?? [],
        };
      } catch {
        return null;
      }
    },

    authenticationOptions(
      credentials: StoredCredential[],
    ): Promise<PublicKeyCredentialRequestOptionsJSON> {
      return generateAuthenticationOptions({
        rpID: cfg.rpId,
        allowCredentials: credentials.map((c) => ({
          id: c.credentialId,
          transports: c.transports,
        })),
        userVerification: "preferred",
      });
    },

    /** Returns the new signature counter, or null when the assertion is invalid. */
    async verifyAuthentication(
      response: unknown,
      expectedChallenge: string,
      stored: StoredCredential,
    ): Promise<number | null> {
      const credential: WebAuthnCredential = {
        id: stored.credentialId,
        publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64url")),
        counter: stored.signCount,
        transports: stored.transports,
      };
      try {
        const result = await verifyAuthenticationResponse({
          response: response as AuthenticationResponseJSON,
          expectedChallenge,
          expectedOrigin: cfg.origin,
          expectedRPID: cfg.rpId,
          credential,
          requireUserVerification: false,
        });
        return result.verified ? result.authenticationInfo.newCounter : null;
      } catch {
        return null;
      }
    },
  };
}
