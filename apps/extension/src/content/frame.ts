import { type Overlay, offsetFrom, setStyles } from "./icon";

export type FramePlace = { anchor: HTMLInputElement } | { corner: "top-right" };

type FrameState = {
  iframe: HTMLIFrameElement;
  nonce: string;
  anchor: HTMLInputElement | null;
  stop: () => void;
};

const MIN_WIDTH = 280;
const MIN_HEIGHT = 32;
const MAX_HEIGHT = 320;
const INITIAL_HEIGHT = 120;
const BANNER_WIDTH = 360;
const GAP = 2;
const CORNER_INSET = 16;

const frames = new WeakMap<ShadowRoot, FrameState>();

function placeUnder(overlay: Overlay, iframe: HTMLIFrameElement, anchor: HTMLInputElement): void {
  const rect = anchor.getBoundingClientRect();
  const at = offsetFrom(overlay, rect);
  setStyles(iframe, {
    top: `${at.top + rect.height + GAP}px`,
    left: `${at.left}px`,
    width: `${Math.max(rect.width, MIN_WIDTH)}px`,
  });
}

/** Follows the anchor field on scroll and resize, one update per animation frame. */
function follow(overlay: Overlay, iframe: HTMLIFrameElement, anchor: HTMLInputElement): () => void {
  const doc = overlay.host.ownerDocument;
  const view = doc.defaultView ?? window;
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    view.requestAnimationFrame(() => {
      scheduled = false;
      if (iframe.isConnected) placeUnder(overlay, iframe, anchor);
    });
  };
  view.addEventListener("resize", schedule, { passive: true });
  doc.addEventListener("scroll", schedule, { capture: true, passive: true });
  return () => {
    view.removeEventListener("resize", schedule);
    doc.removeEventListener("scroll", schedule, { capture: true });
  };
}

/** Mounts the trusted inline page for one session, replacing any frame already open. */
export function openFrame(overlay: Overlay, place: FramePlace, nonce: string): void {
  closeFrame(overlay);
  const iframe = overlay.host.ownerDocument.createElement("iframe");
  setStyles(iframe, {
    border: "0",
    margin: "0",
    padding: "0",
    display: "block",
    "z-index": "2147483647",
    "color-scheme": "normal",
    background: "transparent",
    "pointer-events": "auto",
    height: `${INITIAL_HEIGHT}px`,
  });
  let anchor: HTMLInputElement | null = null;
  let stop = () => {};
  if ("anchor" in place) {
    anchor = place.anchor;
    iframe.style.setProperty("position", "absolute", "important");
    placeUnder(overlay, iframe, anchor);
    stop = follow(overlay, iframe, anchor);
  } else {
    setStyles(iframe, {
      position: "fixed",
      top: `${CORNER_INSET}px`,
      right: `${CORNER_INSET}px`,
      width: `${BANNER_WIDTH}px`,
    });
  }
  iframe.src = `${chrome.runtime.getURL("inline.html")}#${nonce}`;
  overlay.root.append(iframe);
  frames.set(overlay.root, { iframe, nonce, anchor, stop });
}

export function resizeFrame(overlay: Overlay, height: number): void {
  const state = frames.get(overlay.root);
  if (!state || !Number.isFinite(height)) return;
  const clamped = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(height)));
  state.iframe.style.setProperty("height", `${clamped}px`, "important");
}

/** Removes the iframe only; the service worker expires the session on its own. */
export function closeFrame(overlay: Overlay): void {
  const state = frames.get(overlay.root);
  if (!state) return;
  frames.delete(overlay.root);
  state.stop();
  state.iframe.remove();
}

export function frameOpen(overlay: Overlay): boolean {
  return frames.has(overlay.root);
}

/** The session nonce and anchor field (null for the save banner) of the open frame. */
export function openFrameInfo(
  overlay: Overlay,
): { nonce: string; anchor: HTMLInputElement | null } | null {
  const state = frames.get(overlay.root);
  return state ? { nonce: state.nonce, anchor: state.anchor } : null;
}
