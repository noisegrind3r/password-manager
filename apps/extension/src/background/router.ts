import { ContentRequest, type ContentSender, contentSender } from "../shared/content-messages";
import { type Failure, isTrustedSender, Request } from "../shared/messages";
import type { ExtensionController } from "./controller";
import { toErrorCode } from "./errors";

const FORBIDDEN: Failure = { ok: false, error: "forbidden" };

/**
 * The single entry point for runtime messages: sender check, schema check, then the controller.
 * Extension pages speak `Request`; content scripts on web pages speak only `ContentRequest`.
 */
export async function route(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  controller: ExtensionController,
): Promise<unknown> {
  const extensionId = chrome.runtime.id;
  const extensionOrigin = chrome.runtime.getURL("");
  if (isTrustedSender(sender, extensionId, extensionOrigin)) {
    const parsed = Request.safeParse(message);
    if (!parsed.success) return FORBIDDEN;
    try {
      return await controller.handle(parsed.data, sender);
    } catch (error) {
      return { ok: false, error: toErrorCode(error) } satisfies Failure;
    }
  }

  const content = contentSender(sender, extensionId, extensionOrigin);
  if (!content) return FORBIDDEN;
  const reply = await contentReply(message, content, controller);
  recordForE2E(reply);
  return reply;
}

async function contentReply(
  message: unknown,
  content: ContentSender,
  controller: ExtensionController,
): Promise<unknown> {
  const parsed = ContentRequest.safeParse(message);
  if (!parsed.success) {
    // the page controls this message: log its type at most, never its values
    console.warn("rejected content message", messageType(message));
    return FORBIDDEN;
  }
  try {
    return await controller.handleContent(parsed.data, content);
  } catch {
    // no error codes for the page: they could reveal the vault's state
    return { ok: false, error: "unknown" } satisfies Failure;
  }
}

/**
 * E2E only: while the worker global `pmRecord` is an array, everything that reaches a content
 * script (replies here, commands via `ports.toContent`) is appended to it as JSON.
 */
export function recordForE2E(value: unknown): void {
  const log = (globalThis as { pmRecord?: unknown }).pmRecord;
  if (Array.isArray(log)) log.push(JSON.stringify(value));
}

function messageType(message: unknown): string | undefined {
  const type = (message as { type?: unknown } | null)?.type;
  return typeof type === "string" && /^[A-Za-z]{1,32}$/.test(type) ? type : undefined;
}
