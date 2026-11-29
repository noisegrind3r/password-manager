import { type Failure, isTrustedSender, Request } from "../shared/messages";
import type { ExtensionController } from "./controller";
import { toErrorCode } from "./errors";

const FORBIDDEN: Failure = { ok: false, error: "forbidden" };

/** The single entry point for runtime messages: sender check, schema check, then the controller. */
export async function route(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  controller: ExtensionController,
): Promise<unknown> {
  if (!isTrustedSender(sender, chrome.runtime.id, chrome.runtime.getURL(""))) return FORBIDDEN;
  const parsed = Request.safeParse(message);
  if (!parsed.success) return FORBIDDEN;
  try {
    return await controller.handle(parsed.data);
  } catch (error) {
    return { ok: false, error: toErrorCode(error) } satisfies Failure;
  }
}
