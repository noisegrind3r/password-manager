import { fromBase64, toBase64, utf8Encode } from "./encoding";
import { CryptoError } from "./errors";
import { lib } from "./sodium";

const BLOB_VERSION = 1;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
export const KEY_BYTES = 32;

export function generateKey(): Uint8Array {
  return lib().randombytes_buf(KEY_BYTES);
}

/** XChaCha20-Poly1305: returns base64(version | nonce | ciphertext+tag). */
export function encryptBlob(key: Uint8Array, plaintext: Uint8Array, aad: string): string {
  const s = lib();
  const nonce = s.randombytes_buf(NONCE_BYTES);
  const ciphertext = s.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    utf8Encode(aad),
    null,
    nonce,
    key,
  );
  const out = new Uint8Array(1 + NONCE_BYTES + ciphertext.length);
  out[0] = BLOB_VERSION;
  out.set(nonce, 1);
  out.set(ciphertext, 1 + NONCE_BYTES);
  return toBase64(out);
}

export function decryptBlob(key: Uint8Array, blob: string, aad: string): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(blob);
  } catch {
    throw new CryptoError("blob is not valid base64");
  }
  if (bytes.length < 1 + NONCE_BYTES + TAG_BYTES) throw new CryptoError("blob is too short");
  if (bytes[0] !== BLOB_VERSION) throw new CryptoError(`unsupported blob version ${bytes[0]}`);
  const nonce = bytes.subarray(1, 1 + NONCE_BYTES);
  const ciphertext = bytes.subarray(1 + NONCE_BYTES);
  try {
    return lib().crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      ciphertext,
      utf8Encode(aad),
      nonce,
      key,
    );
  } catch {
    throw new CryptoError("decryption failed");
  }
}
