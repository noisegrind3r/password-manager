import { KdfParams } from "@pm/api";
import { CryptoError } from "./errors";
import { lib } from "./sodium";

export const SALT_BYTES = 16;
const KDF_CONTEXT = "pmkeys01"; // libsodium requires exactly 8 bytes
const SUBKEY_ENC = 1;
const SUBKEY_AUTH = 2;

/** Rejects parameters below the protocol floor so a hostile server cannot weaken the KDF. */
export function assertKdfParams(params: KdfParams): void {
  if (!KdfParams.safeParse(params).success) {
    throw new CryptoError("KDF parameters are outside the allowed range");
  }
}

export function deriveMasterKey(password: string, salt: Uint8Array, params: KdfParams): Uint8Array {
  assertKdfParams(params);
  if (salt.length !== SALT_BYTES) throw new CryptoError("salt must be 16 bytes");
  const s = lib();
  try {
    return s.crypto_pwhash(
      32,
      password,
      salt,
      params.t,
      params.m * 1024,
      s.crypto_pwhash_ALG_ARGON2ID13,
    );
  } catch {
    throw new CryptoError("key derivation failed (not enough memory for these parameters?)");
  }
}

export function deriveSubkeys(masterKey: Uint8Array): { encKey: Uint8Array; authKey: Uint8Array } {
  const s = lib();
  return {
    encKey: s.crypto_kdf_derive_from_key(32, SUBKEY_ENC, KDF_CONTEXT, masterKey),
    authKey: s.crypto_kdf_derive_from_key(32, SUBKEY_AUTH, KDF_CONTEXT, masterKey),
  };
}
