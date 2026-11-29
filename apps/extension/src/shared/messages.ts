import { z } from "zod";

const id = z.string().min(1).max(100);

export const Nonce = z.string().regex(/^[A-Za-z0-9_-]{22}$/);
export const InlineKind = z.enum(["login", "newPassword", "otp", "save"]);
export type InlineKind = z.infer<typeof InlineKind>;

export const Request = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping") }),
  z.object({ type: z.literal("getState"), tabId: z.number().int().nonnegative().optional() }),
  z.object({
    type: z.literal("signIn"),
    email: z.string().min(1).max(320),
    password: z.string().min(1).max(1024),
  }),
  z.object({
    type: z.literal("twoFactor"),
    method: z.enum(["totp", "recovery"]),
    code: z.string().min(1).max(64),
  }),
  z.object({ type: z.literal("cancelSignIn") }),
  z.object({ type: z.literal("unlock"), password: z.string().min(1).max(1024) }),
  z.object({ type: z.literal("lock") }),
  z.object({ type: z.literal("signOut") }),
  z.object({ type: z.literal("getItem"), id }),
  z.object({ type: z.literal("reveal"), id }),
  z.object({ type: z.literal("totpCode"), id }),
  z.object({
    type: z.literal("copyField"),
    id,
    field: z.enum(["username", "password", "totp"]),
  }),
  z.object({ type: z.literal("copyText"), text: z.string().min(1).max(10_000) }),
  z.object({ type: z.literal("fill"), id, tabId: z.number().int().nonnegative() }),
  z.object({ type: z.literal("getSettings") }),
  z.object({ type: z.literal("setServer"), url: z.string().min(1).max(2000) }),
  z.object({ type: z.literal("inlineContext"), nonce: Nonce }),
  z.object({ type: z.literal("inlineFill"), nonce: Nonce, id }),
  z.object({ type: z.literal("inlineOtp"), nonce: Nonce, id }),
  z.object({
    type: z.literal("inlineUseGenerated"),
    nonce: Nonce,
    password: z.string().min(1).max(1000),
  }),
  z.object({
    type: z.literal("inlineSave"),
    nonce: Nonce,
    decision: z.enum(["confirm", "dismiss"]),
  }),
  z.object({ type: z.literal("inlineClose"), nonce: Nonce }),
  z.object({ type: z.literal("inlineUnlock"), nonce: Nonce }),
  z.object({
    type: z.literal("inlineResize"),
    nonce: Nonce,
    height: z.number().int().min(32).max(320),
  }),
  z.object({ type: z.literal("offscreenDone"), seq: z.number().int().nonnegative() }),
]);
export type Request = z.infer<typeof Request>;

export type ErrorCode =
  | "forbidden"
  | "network"
  | "server_unreachable"
  | "invalid_server"
  | "wrong_password"
  | "invalid_two_factor"
  | "two_factor_setup_required"
  | "account_disabled"
  | "rate_limited"
  | "session_expired"
  | "locked"
  | "no_fields"
  | "origin_mismatch"
  | "not_fillable"
  | "not_found"
  | "save_failed"
  | "conflict"
  | "inline_expired"
  | "unknown";

export type Failure = { ok: false; error: ErrorCode };

/**
 * Only the extension's own pages may talk to the service worker. `tab` is deliberately not
 * checked (E2E opens popup.html in a tab); content scripts carry the page URL and are rejected.
 */
export function isTrustedSender(
  sender: { id?: string; url?: string },
  extensionId: string,
  extensionOrigin: string,
): boolean {
  // without the slash, "chrome-extension://<id>" would also prefix a lookalike "<id>x"
  const origin = extensionOrigin.endsWith("/") ? extensionOrigin : `${extensionOrigin}/`;
  return (
    sender.id === extensionId && typeof sender.url === "string" && sender.url.startsWith(origin)
  );
}
