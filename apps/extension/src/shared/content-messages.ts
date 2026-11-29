import { z } from "zod";
import { InlineKind } from "./messages";

/** Messages from the untrusted content script. Everything here is page-controlled input. */
export const ContentRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("openInline"), kind: InlineKind }),
  z.object({
    type: z.literal("submitted"),
    username: z.string().max(1000).optional(),
    password: z.string().min(1).max(1000),
    newPassword: z.string().min(1).max(1000).optional(),
  }),
  z.object({ type: z.literal("firstStep"), username: z.string().min(1).max(1000) }),
  z.object({ type: z.literal("pendingSave") }),
]);
export type ContentRequest = z.infer<typeof ContentRequest>;

/** Commands to the content script; each names the session whose iframe it applies to. */
export type ToContent =
  | { type: "closeInline"; nonce: string }
  | { type: "resizeInline"; nonce: string; height: number };

export type ContentSender = {
  tabId: number;
  frameId: number;
  documentId: string;
  url: string;
  origin: string;
};

/** Returns the verified identity of a content script on a web page, or null for anything else. */
export function contentSender(
  sender: chrome.runtime.MessageSender,
  extensionId: string,
  extensionOrigin: string,
): ContentSender | null {
  if (sender.id !== extensionId) return null;
  const tabId = sender.tab?.id;
  if (typeof tabId !== "number") return null;
  if (typeof sender.frameId !== "number") return null;
  if (typeof sender.documentId !== "string") return null;
  if (typeof sender.url !== "string" || sender.url.startsWith(extensionOrigin)) return null;
  let parsed: URL;
  try {
    parsed = new URL(sender.url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const origin =
    typeof sender.origin === "string" && sender.origin === parsed.origin
      ? sender.origin
      : parsed.origin;
  return {
    tabId,
    frameId: sender.frameId,
    documentId: sender.documentId,
    url: sender.url,
    origin,
  };
}
