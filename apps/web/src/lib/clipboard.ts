type Timers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const DEFAULT_TIMERS: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const CLIPBOARD_CLEAR_MS = 30_000;

type FocusEnv = {
  window: EventTarget;
  document: EventTarget & { visibilityState: string };
};

const DEFAULT_ENV = (): FocusEnv => ({ window, document });

/**
 * Copies text and clears the clipboard later, unless something newer was copied meanwhile.
 * Browsers reject clipboard writes from an unfocused tab; then the clear waits (once) for the
 * tab to become focused or visible again.
 */
export function createClipboard(
  clipboard: Pick<Clipboard, "writeText">,
  timers: Timers = DEFAULT_TIMERS,
  clearAfterMs = CLIPBOARD_CLEAR_MS,
  getEnv: () => FocusEnv = DEFAULT_ENV,
) {
  let timer: unknown = null;
  let stopWaiting: (() => void) | null = null;

  function cancel() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    stopWaiting?.();
    stopWaiting = null;
  }

  function waitForFocus() {
    const env = getEnv();
    const retry = () => {
      if (env.document.visibilityState === "hidden") return;
      stopWaiting?.();
      stopWaiting = null;
      void clipboard.writeText("").catch(() => {});
    };
    env.window.addEventListener("focus", retry);
    env.document.addEventListener("visibilitychange", retry);
    stopWaiting = () => {
      env.window.removeEventListener("focus", retry);
      env.document.removeEventListener("visibilitychange", retry);
    };
  }

  return {
    async copy(text: string): Promise<void> {
      await clipboard.writeText(text);
      cancel();
      timer = timers.setTimeout(() => {
        timer = null;
        clipboard.writeText("").catch(() => {
          if (timer === null && stopWaiting === null) waitForFocus();
        });
      }, clearAfterMs);
    },
  };
}

export const appClipboard = createClipboard({
  writeText: (text) => navigator.clipboard.writeText(text),
});
