import { base32Decode } from "./base32";
import { TotpError } from "./totp-error";

export { TotpError };

export type TotpParams = {
  secret: Uint8Array<ArrayBuffer>;
  digits: 6 | 8;
  period: number;
  algorithm: "SHA-1" | "SHA-256" | "SHA-512";
};

const ALGORITHMS: Record<string, TotpParams["algorithm"]> = {
  SHA1: "SHA-1",
  SHA256: "SHA-256",
  SHA512: "SHA-512",
};

/** Accepts an otpauth://totp/… URI or a bare base32 secret. */
export function parseTotpSecret(input: string): TotpParams {
  const trimmed = input.trim();
  let secretText = trimmed;
  let digits = 6;
  let period = 30;
  let algorithm: TotpParams["algorithm"] = "SHA-1";
  if (/^otpauth:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new TotpError("invalid otpauth URI");
    }
    if (url.host.toLowerCase() !== "totp") throw new TotpError("only TOTP URIs are supported");
    secretText = url.searchParams.get("secret") ?? "";
    digits = Number(url.searchParams.get("digits") ?? "6");
    period = Number(url.searchParams.get("period") ?? "30");
    const algorithmParam = (url.searchParams.get("algorithm") ?? "SHA1").toUpperCase();
    const mapped = ALGORITHMS[algorithmParam];
    if (!mapped) throw new TotpError(`unsupported algorithm ${algorithmParam}`);
    algorithm = mapped;
  }
  if (digits !== 6 && digits !== 8) throw new TotpError("digits must be 6 or 8");
  if (!Number.isInteger(period) || period < 1 || period > 300) {
    throw new TotpError("period must be 1..300 seconds");
  }
  const secret = base32Decode(secretText);
  if (secret.length === 0) throw new TotpError("secret is empty");
  return { secret, digits, period, algorithm };
}

export async function totpNow(
  params: TotpParams,
  nowMs: number,
): Promise<{ code: string; secondsRemaining: number }> {
  const seconds = Math.floor(nowMs / 1000);
  const counter = Math.floor(seconds / params.period);
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter));
  const key = await crypto.subtle.importKey(
    "raw",
    params.secret,
    { name: "HMAC", hash: params.algorithm },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, message));
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = new DataView(mac.buffer).getUint32(offset) & 0x7fffffff;
  const code = (binary % 10 ** params.digits).toString().padStart(params.digits, "0");
  return { code, secondsRemaining: params.period - (seconds % params.period) };
}
