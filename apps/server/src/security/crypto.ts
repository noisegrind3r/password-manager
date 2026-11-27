import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import sodium from "libsodium-wrappers-sumo";

let ready = false;
let dummyHash = "";

export async function initServerCrypto(): Promise<void> {
  if (ready) return;
  await sodium.ready;
  ready = true;
  dummyHash = hashAuthKey(randomToken());
}

function lib(): typeof sodium {
  if (!ready) throw new Error("initServerCrypto() must be awaited first");
  return sodium;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

/** Tokens are high-entropy, so a fast hash is enough to keep them unusable if the DB leaks. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

export function hashAuthKey(authKey: string): string {
  const s = lib();
  return s.crypto_pwhash_str(
    authKey,
    s.crypto_pwhash_OPSLIMIT_INTERACTIVE,
    s.crypto_pwhash_MEMLIMIT_INTERACTIVE,
  );
}

export function verifyAuthKey(hash: string, authKey: string): boolean {
  return lib().crypto_pwhash_str_verify(hash, authKey);
}

/** Costs the same as a real verification so unknown emails cannot be detected by timing. */
export function burnVerification(authKey: string): void {
  lib().crypto_pwhash_str_verify(dummyHash, authKey);
}

/** Deterministic per-email salt returned by prelogin for emails that are not registered. */
export function fakeKdfSalt(serverSecret: Uint8Array, email: string): string {
  return createHmac("sha256", serverSecret)
    .update(`prelogin:${email}`, "utf8")
    .digest()
    .subarray(0, 16)
    .toString("base64");
}

const SECRET_AAD = "pm:server-secret";

export function sealSecret(key: Uint8Array, plaintext: string): string {
  const s = lib();
  const nonce = s.randombytes_buf(24);
  const ciphertext = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    SECRET_AAD,
    null,
    nonce,
    key,
  );
  return Buffer.concat([nonce, ciphertext]).toString("base64");
}

export function openSecret(key: Uint8Array, sealed: string): string {
  const bytes = Buffer.from(sealed, "base64");
  const plaintext = lib().crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    bytes.subarray(24),
    SECRET_AAD,
    bytes.subarray(0, 24),
    key,
  );
  return Buffer.from(plaintext).toString("utf8");
}
