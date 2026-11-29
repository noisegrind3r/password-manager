export const CLEAR_AFTER_MS = 30_000;

/** The parts of the chrome API the clipboard drives (a fake in tests). */
export type ClipboardApi = {
  offscreen: Pick<typeof chrome.offscreen, "createDocument" | "closeDocument">;
  runtime: Pick<typeof chrome.runtime, "getContexts" | "sendMessage">;
};

/** All copying goes through the offscreen document, which clears the clipboard itself. */
export function createClipboard(api: ClipboardApi): {
  copy(text: string): Promise<void>;
  done(): Promise<void>;
} {
  let creating: Promise<void> | null = null;

  async function ensureDocument(): Promise<void> {
    if ((await api.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length > 0)
      return;
    creating ??= api.offscreen
      .createDocument({
        url: "offscreen.html",
        reasons: [chrome.offscreen.Reason.CLIPBOARD],
        justification: "Copy secrets and clear the clipboard after 30 seconds",
      })
      .finally(() => {
        creating = null;
      });
    await creating;
  }

  return {
    async copy(text) {
      await ensureDocument();
      await api.runtime.sendMessage({
        target: "offscreen",
        type: "copy",
        text,
        clearAfterMs: CLEAR_AFTER_MS,
      });
    },
    async done() {
      await api.offscreen.closeDocument().catch(() => {});
    },
  };
}
