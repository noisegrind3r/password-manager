import { randomBytes } from "node:crypto";
import { hashToken } from "./crypto";
import { base32Encode } from "./totp";

/** 80-bit codes such as "abcd-efgh-ijkl-mnop". */
export function generateRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const raw = base32Encode(randomBytes(10)).toLowerCase();
    return raw.match(/.{4}/g)?.join("-") ?? raw;
  });
}

function normalize(code: string): string {
  return code.toLowerCase().replace(/[^a-z2-7]/g, "");
}

/** Codes carry 80 bits of entropy, so SHA-256 is sufficient. */
export function hashRecoveryCode(code: string): string {
  return hashToken(normalize(code));
}
