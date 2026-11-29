import { z } from "zod";

const CopyMessage = z.object({
  target: z.literal("offscreen"),
  type: z.literal("copy"),
  text: z.string(),
  seq: z.number().int().nonnegative(),
  clearAfterMs: z.number().int().positive().max(600_000),
});

/** Non-empty on purpose: copying an empty selection leaves the clipboard unchanged. */
export const CLEAR_SENTINEL = "\u0000";
export const RETRY_AFTER_MS = 1000;

export type OffscreenDeps = {
  runtimeId: string;
  /** Resolves once the text is on the clipboard; rejects if it could not be written. */
  write(text: string): Promise<void>;
  send(message: { type: "offscreenDone"; seq: number }): Promise<unknown>;
};

/** Returns a promise with the reply when the message is for this page, otherwise null. */
export function createOffscreenHandler(deps: OffscreenDeps) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function clear(seq: number, retry: boolean): Promise<void> {
    try {
      await deps.write(CLEAR_SENTINEL);
    } catch {
      // never report a clear that did not happen, and never close the document over it
      if (retry) timer = setTimeout(() => void clear(seq, false), RETRY_AFTER_MS);
      return;
    }
    await deps.send({ type: "offscreenDone", seq }).catch(() => {});
  }

  return function handle(
    message: unknown,
    sender: { id?: string; tab?: unknown },
  ): Promise<{ ok: boolean }> | null {
    if (sender.id !== deps.runtimeId || sender.tab !== undefined) return null;
    const parsed = CopyMessage.safeParse(message);
    if (!parsed.success) return null;
    const { text, seq, clearAfterMs } = parsed.data;
    return deps.write(text).then(
      () => {
        clearTimeout(timer);
        timer = setTimeout(() => void clear(seq, true), clearAfterMs);
        return { ok: true };
      },
      () => ({ ok: false }),
    );
  };
}

/** Real clipboard: the async API (needs focus), then a selected textarea and execCommand. */
export async function writeClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // an offscreen document is never focused, so this is the normal path
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  try {
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    if (!document.execCommand("copy")) throw new Error("copy command failed");
  } finally {
    area.remove();
  }
}
