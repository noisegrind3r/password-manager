type Timers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const DEFAULT_TIMERS: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const CLIPBOARD_CLEAR_MS = 30_000;

/** Copies text and clears the clipboard later, unless something newer was copied meanwhile. */
export function createClipboard(
  clipboard: Pick<Clipboard, "writeText">,
  timers: Timers = DEFAULT_TIMERS,
  clearAfterMs = CLIPBOARD_CLEAR_MS,
) {
  let timer: unknown = null;
  return {
    async copy(text: string): Promise<void> {
      await clipboard.writeText(text);
      if (timer !== null) timers.clearTimeout(timer);
      timer = timers.setTimeout(() => {
        timer = null;
        void clipboard.writeText("").catch(() => {});
      }, clearAfterMs);
    },
  };
}

export const appClipboard = createClipboard({
  writeText: (text) => navigator.clipboard.writeText(text),
});
