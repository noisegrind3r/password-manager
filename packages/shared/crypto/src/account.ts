import { DEFAULT_KDF_PARAMS, type KdfParams } from "@pm/api";
import { AAD } from "./aad";
import { decryptBlob, encryptBlob, generateKey } from "./aead";
import { fromBase64, randomBytes, toBase64 } from "./encoding";
import { CryptoError } from "./errors";
import { deriveMasterKey, deriveSubkeys, SALT_BYTES } from "./kdf";
import { lib } from "./sodium";

/** What the client sends to the server at registration. */
export type RegistrationMaterial = {
  kdfSalt: string;
  kdfParams: KdfParams;
  authKey: string;
  protectedUserKey: string;
  publicKey: string;
  encryptedPrivateKey: string;
};

/** The wrapped key material the server returns at login and sync. */
export type WrappedAccountKeys = {
  protectedUserKey: string;
  encryptedPrivateKey: string;
  publicKey: string;
};

export type AccountKeys = { userKey: Uint8Array; publicKey: Uint8Array; privateKey: Uint8Array };
export type LoginKeys = { encKey: Uint8Array; authKey: string };

/** Untrusted server input: malformed base64 must surface as a CryptoError, not a raw Error. */
function decodeBase64(value: string, what: string): Uint8Array {
  try {
    return fromBase64(value);
  } catch {
    throw new CryptoError(`${what} is not valid base64`);
  }
}

export function deriveLoginKeys(
  masterPassword: string,
  kdfSalt: string,
  kdfParams: KdfParams,
): LoginKeys {
  const masterKey = deriveMasterKey(
    masterPassword.normalize("NFKC"),
    decodeBase64(kdfSalt, "KDF salt"),
    kdfParams,
  );
  const { encKey, authKey } = deriveSubkeys(masterKey);
  lib().memzero(masterKey);
  return { encKey, authKey: toBase64(authKey) };
}

export function createAccount(
  masterPassword: string,
  kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): { material: RegistrationMaterial; keys: AccountKeys } {
  const kdfSalt = toBase64(randomBytes(SALT_BYTES));
  const { encKey, authKey } = deriveLoginKeys(masterPassword, kdfSalt, kdfParams);
  try {
    const userKey = generateKey();
    const { publicKey, privateKey } = lib().crypto_box_keypair();
    return {
      material: {
        kdfSalt,
        kdfParams,
        authKey,
        protectedUserKey: encryptBlob(encKey, userKey, AAD.userKey),
        publicKey: toBase64(publicKey),
        encryptedPrivateKey: encryptBlob(userKey, privateKey, AAD.privateKey),
      },
      keys: { userKey, publicKey, privateKey },
    };
  } finally {
    lib().memzero(encKey);
  }
}

export function unlockAccount(encKey: Uint8Array, wrapped: WrappedAccountKeys): AccountKeys {
  const userKey = decryptBlob(encKey, wrapped.protectedUserKey, AAD.userKey);
  let privateKey: Uint8Array | null = null;
  try {
    privateKey = decryptBlob(userKey, wrapped.encryptedPrivateKey, AAD.privateKey);
    const publicKey = decodeBase64(wrapped.publicKey, "public key");
    const derived = lib().crypto_scalarmult_base(privateKey);
    if (publicKey.length !== derived.length || !lib().memcmp(publicKey, derived)) {
      throw new CryptoError("public key does not match the private key");
    }
    return { userKey, publicKey, privateKey };
  } catch (error) {
    lib().memzero(userKey);
    if (privateKey) lib().memzero(privateKey);
    throw error;
  }
}

export function rewrapUserKey(
  newMasterPassword: string,
  userKey: Uint8Array,
  kdfParams: KdfParams = DEFAULT_KDF_PARAMS,
): { kdfSalt: string; kdfParams: KdfParams; authKey: string; protectedUserKey: string } {
  const kdfSalt = toBase64(randomBytes(SALT_BYTES));
  const { encKey, authKey } = deriveLoginKeys(newMasterPassword, kdfSalt, kdfParams);
  try {
    return {
      kdfSalt,
      kdfParams,
      authKey,
      protectedUserKey: encryptBlob(encKey, userKey, AAD.userKey),
    };
  } finally {
    lib().memzero(encKey);
  }
}
