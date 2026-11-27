import { lib } from "./sodium";

export const toBase64 = (bytes: Uint8Array): string =>
  lib().to_base64(bytes, lib().base64_variants.ORIGINAL);
export const fromBase64 = (value: string): Uint8Array =>
  lib().from_base64(value, lib().base64_variants.ORIGINAL);
export const utf8Encode = (value: string): Uint8Array => new TextEncoder().encode(value);
export const utf8Decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
export const randomBytes = (length: number): Uint8Array => lib().randombytes_buf(length);

/** Overwrites key material in place; call as soon as a derived key is no longer needed. */
export const wipe = (bytes: Uint8Array): void => lib().memzero(bytes);
