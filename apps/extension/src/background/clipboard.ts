export const CLEAR_AFTER_MS = 30_000;

/** The parts of the chrome API the clipboard drives (a fake in tests). */
export type ClipboardApi = {
  offscreen: Pick<typeof chrome.offscreen, "createDocument" | "closeDocument">;
  runtime: Pick<typeof chrome.runtime, "getContexts" | "sendMessage">;
};

/**
 * All copying goes through the offscreen document, which clears the clipboard itself. Every copy
 * carries a `seq`; the document is closed only for the latest one, so a copy that arrives while
 * a clear is being reported keeps its timer. copy and done run one at a time.
 */
export function createClipboard(api: ClipboardApi): {
  copy(text: string): Promise<void>;
  done(seq: number): Promise<void>;
} {
  let lastSeq = 0;
  let creating: Promise<void> | null = null;
  let chain: Promise<unknown> = Promise.resolve();

  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = chain.then(run, run);
    chain = next.catch(() => {});
    return next;
  };

  async function ensureDocument(): Promise<void> {
    if ((await api.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length > 0)
      return;
    creating ??= api.offscreen
      .createDocument({
        url: "offscreen.html",
        reasons: ["CLIPBOARD" as chrome.offscreen.Reason],
        justification: "Copy secrets and clear the clipboard after 30 seconds",
      })
      .catch((error: unknown) => {
        // a concurrent creation (another worker wake-up) already made it
        if (!/single offscreen/i.test(String((error as Error | undefined)?.message))) throw error;
      })
      .finally(() => {
        creating = null;
      });
    await creating;
  }

  return {
    copy: (text) =>
      serial(async () => {
        await ensureDocument();
        const previous = lastSeq;
        // wall-clock based, so a copy made before a worker restart still matches its `done`
        const seq = Math.max(previous + 1, Date.now() * 1000);
        lastSeq = seq;
        const reply = (await api.runtime.sendMessage({
          target: "offscreen",
          type: "copy",
          text,
          seq,
          clearAfterMs: CLEAR_AFTER_MS,
        })) as { ok?: boolean } | undefined;
        if (reply?.ok !== true) {
          lastSeq = previous;
          throw new Error("clipboard write failed");
        }
      }),
    done: (seq) =>
      serial(async () => {
        // 0: a restarted worker has made no copy since, so nothing newer can be pending
        if (lastSeq !== 0 && seq !== lastSeq) return;
        await api.offscreen.closeDocument().catch(() => {});
      }),
  };
}
