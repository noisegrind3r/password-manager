import { createHmac } from "node:crypto";
import { type BrowserContext, test as base, expect, type Page } from "@playwright/test";
import { CONTROL_PORT } from "./ports";

export { expect };

export const PASSWORD = "Correct-Horse-Battery-Staple-2026";
let counter = 0;
export const uniqueEmail = (prefix = "user") =>
  `${prefix}-${Date.now()}-${counter++}-${Math.floor(Math.random() * 1e6)}@example.com`;

const HIBP = "https://api.pwnedpasswords.com/**";

/**
 * Fails the test on page errors and console errors. All "Failed to load resource" lines are
 * ignored: HTTP error statuses are part of normal flows.
 */
export async function guardContext(context: BrowserContext): Promise<string[]> {
  const errors: string[] = [];
  context.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
      errors.push(message.text());
    }
  });
  context.on("weberror", (error) => errors.push(`pageerror: ${error.error().message}`));
  await context.route(HIBP, (route) =>
    route.fulfill({ status: 200, contentType: "text/plain", body: "" }),
  );
  return errors;
}

export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ context }, use) => {
      const errors = await guardContext(context);
      await use(errors);
      expect(errors, "console errors").toEqual([]);
    },
    { auto: true },
  ],
});

export async function invite(role: "user" | "admin" = "user"): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${CONTROL_PORT}/invite?role=${role}`, {
    method: "POST",
  });
  if (!response.ok) throw new Error(`invite failed: ${response.status}`);
  return ((await response.json()) as { token: string }).token;
}

/** Puts the instance settings back to their defaults, whatever a test left behind. */
export async function resetInstanceSettings(): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${CONTROL_PORT}/reset-instance-settings`, {
    method: "POST",
  });
  if (!response.ok) throw new Error(`reset failed: ${response.status}`);
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.replace(/[\s=]/g, "").toUpperCase()) {
    value = ((value << 5) | BASE32.indexOf(char)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const totpStep = (timeMs = Date.now()) => Math.floor(timeMs / 30_000);

export function totpCode(secret: string, timeMs = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(totpStep(timeMs)));
  const hmac = createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  return ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

/** A code from a step later than `afterStep` (the server refuses replayed steps). */
export async function freshTotp(secret: string, afterStep: number): Promise<string> {
  while (totpStep() <= afterStep) await new Promise((r) => setTimeout(r, 500));
  return totpCode(secret);
}

export async function addVirtualAuthenticator(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "usb",
      hasResidentKey: false,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}
