import { z } from "zod";

const Key = z.base64().length(44, "must be 32 random bytes encoded as base64");

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  SERVER_SECRET: Key,
  TOTP_ENCRYPTION_KEY: Key,
  WEBAUTHN_RP_ID: z.string().min(1),
  WEBAUTHN_RP_NAME: z.string().min(1).default("Password Manager"),
  WEBAUTHN_ORIGIN: z.url(),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().min(1).default("127.0.0.1"),
  TRUST_PROXY: z.enum(["true", "false"]).default("false"),
});

export type Config = {
  databaseUrl: string;
  /** HMAC key for fake prelogin salts. */
  serverSecret: Uint8Array;
  /** Encrypts TOTP secrets at rest. */
  totpKey: Uint8Array;
  webauthn: { rpId: string; rpName: string; origin: string };
  port: number;
  host: string;
  trustProxy: boolean;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = Env.safeParse(env);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join("\n")}`);
  }
  const e = result.data;
  return {
    databaseUrl: e.DATABASE_URL,
    serverSecret: new Uint8Array(Buffer.from(e.SERVER_SECRET, "base64")),
    totpKey: new Uint8Array(Buffer.from(e.TOTP_ENCRYPTION_KEY, "base64")),
    webauthn: { rpId: e.WEBAUTHN_RP_ID, rpName: e.WEBAUTHN_RP_NAME, origin: e.WEBAUTHN_ORIGIN },
    port: e.PORT,
    host: e.HOST,
    trustProxy: e.TRUST_PROXY === "true",
  };
}
