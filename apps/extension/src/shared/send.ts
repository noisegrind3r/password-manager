import type { Failure, Request } from "./messages";

const RETRY_DELAY_MS = 200;
/** Only these may be sent twice; a mutating request whose answer was lost must not be replayed. */
const RETRYABLE: ReadonlySet<Request["type"]> = new Set([
  "getState",
  "getItem",
  "getSettings",
  "totpCode",
  "ping",
]);
const unknown: Failure = { ok: false, error: "unknown" };

async function attempt(request: Request): Promise<unknown> {
  try {
    return await chrome.runtime.sendMessage(request);
  } catch {
    return undefined; // the worker was asleep or restarting
  }
}

/**
 * Sends one request to the service worker. No answer (a rejection or an undefined reply) to a
 * read-only request is retried once after 200 ms (a mutating one is sent once), then reported as `unknown`; the caller maps it with errorMessage().
 */
export async function send<T>(request: Request): Promise<T | Failure> {
  let reply = await attempt(request);
  if (reply === undefined && RETRYABLE.has(request.type)) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    reply = await attempt(request);
  }
  return reply === undefined || reply === null ? unknown : (reply as T | Failure);
}
