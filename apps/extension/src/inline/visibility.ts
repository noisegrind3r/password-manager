const DEFAULT_HOLD_MS = 500;

/** Chrome's IntersectionObserver v2 (`trackVisibility`) is not in the DOM typings. */
type V2Init = IntersectionObserverInit & { trackVisibility: boolean; delay: number };
type V2Entry = IntersectionObserverEntry & { isVisible?: boolean };

export const visibilitySupported = (): boolean =>
  typeof IntersectionObserver !== "undefined" && "isVisible" in IntersectionObserverEntry.prototype;

/**
 * Calls `onChange(true)` once `target` has been truly visible (not covered, not translucent)
 * for `holdMs` in a row, and `onChange(false)` as soon as it is not. Returns a disposer.
 */
export function watchVisibility(
  target: Element,
  onChange: (visible: boolean) => void,
  opts: { holdMs?: number } = {},
): () => void {
  const holdMs = opts.holdMs ?? DEFAULT_HOLD_MS;
  if (!visibilitySupported()) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let visible = false;
  const set = (value: boolean) => {
    if (value === visible) return;
    visible = value;
    onChange(value);
  };
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries[entries.length - 1] as V2Entry | undefined;
      if (!entry) return;
      if (entry.isVisible === true) {
        if (timer === null && !visible) {
          timer = setTimeout(() => {
            timer = null;
            set(true);
          }, holdMs);
        }
      } else {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        set(false);
      }
    },
    { trackVisibility: true, delay: 100, threshold: [1] } as V2Init,
  );
  observer.observe(target);
  return () => {
    if (timer !== null) clearTimeout(timer);
    observer.disconnect();
  };
}

/**
 * Clicks count only while the frame has been visible for a while: a page cannot cover or fade
 * the iframe and then trick the user into a click. The whole document element is observed
 * (the frame is the page), so `_target` is only the caller's anchor.
 */
export function createClickGuard(
  _target: Element,
  holdMs = DEFAULT_HOLD_MS,
): { allowed(): boolean; dispose(): void } {
  let ok = false;
  const dispose = watchVisibility(
    document.documentElement,
    (visible) => {
      ok = visible;
    },
    { holdMs },
  );
  return { allowed: () => ok, dispose };
}
