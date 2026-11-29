import { type FieldKind, isVisible } from "../page/fields";
import type { Field } from "./detect";

/** The extension's layer over the page: a custom element whose shadow root the page cannot reach. */
export type Overlay = { host: HTMLElement; root: ShadowRoot };

type Activate = (el: HTMLInputElement, kind: FieldKind) => void;
type IconEntry = { icon: HTMLElement; kind: FieldKind };
type IconState = {
  icons: WeakMap<HTMLInputElement, IconEntry>;
  /** The fields that have an icon now; their entries are dropped with them. */
  present: Set<HTMLInputElement>;
  onActivate: Activate;
  scheduled: boolean;
};

const ICON_SIZE = 16;
const ICON_INSET = 6;
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2.5" y="7" width="11" height="7.5" rx="1.5" fill="#2563eb"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="#2563eb" stroke-width="1.6"/><circle cx="8" cy="10.75" r="1.25" fill="#fff"/></svg>`;

const states = new WeakMap<ShadowRoot, IconState>();

/** Inline `!important` styles, which page stylesheets cannot override. */
export function setStyles(el: HTMLElement, styles: Record<string, string>): void {
  for (const [name, value] of Object.entries(styles))
    el.style.setProperty(name, value, "important");
}

export function createOverlay(doc: Document): Overlay {
  const host = doc.createElement("pm-overlay");
  setStyles(host, {
    all: "initial",
    display: "block",
    position: "absolute",
    top: "0",
    left: "0",
    width: "0",
    height: "0",
    overflow: "visible",
    "z-index": "2147483647",
    "pointer-events": "none",
  });
  const root = host.attachShadow({ mode: "closed" });
  doc.documentElement.append(host);
  return { host, root };
}

/** Where a box at viewport position `rect` sits relative to the overlay host. */
export function offsetFrom(overlay: Overlay, rect: DOMRect): { top: number; left: number } {
  const origin = overlay.host.getBoundingClientRect();
  return { top: rect.top - origin.top, left: rect.left - origin.left };
}

function position(overlay: Overlay, el: HTMLInputElement, icon: HTMLElement): void {
  if (!el.isConnected || !isVisible(el)) {
    icon.style.setProperty("display", "none", "important");
    return;
  }
  const rect = el.getBoundingClientRect();
  const at = offsetFrom(overlay, rect);
  setStyles(icon, {
    display: "block",
    top: `${at.top + (rect.height - ICON_SIZE) / 2}px`,
    left: `${at.left + rect.width - ICON_SIZE - ICON_INSET}px`,
  });
}

function positionAll(overlay: Overlay, state: IconState): void {
  for (const el of state.present) {
    const entry = state.icons.get(el);
    if (entry) position(overlay, el, entry.icon);
  }
}

function init(overlay: Overlay): IconState {
  const state: IconState = {
    icons: new WeakMap(),
    present: new Set(),
    onActivate: () => {},
    scheduled: false,
  };
  states.set(overlay.root, state);
  const view = overlay.host.ownerDocument.defaultView ?? window;
  const schedule = () => {
    if (state.scheduled) return;
    state.scheduled = true;
    view.requestAnimationFrame(() => {
      state.scheduled = false;
      positionAll(overlay, state);
    });
  };
  view.addEventListener("resize", schedule, { passive: true });
  // scroll does not bubble; capturing at the document also sees inner scroll containers
  overlay.host.ownerDocument.addEventListener("scroll", schedule, { capture: true, passive: true });
  return state;
}

function createIcon(overlay: Overlay, state: IconState, el: HTMLInputElement): HTMLElement {
  const icon = overlay.host.ownerDocument.createElement("div");
  icon.dataset.pmIcon = "";
  icon.innerHTML = SVG;
  setStyles(icon, {
    position: "absolute",
    width: `${ICON_SIZE}px`,
    height: `${ICON_SIZE}px`,
    margin: "0",
    padding: "0",
    cursor: "pointer",
    "pointer-events": "auto",
  });
  // pointerdown with preventDefault keeps the focus in the page field
  const keepFocus = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  icon.addEventListener("pointerdown", (e) => {
    keepFocus(e);
    if (!e.isTrusted || e.button !== 0) return;
    const entry = state.icons.get(el);
    if (entry && state.present.has(el)) state.onActivate(el, entry.kind);
  });
  icon.addEventListener("mousedown", keepFocus);
  icon.addEventListener("click", keepFocus);
  return icon;
}

/** Draws one icon per field, drops icons of fields that are gone, never touches the fields. */
export function syncIcons(overlay: Overlay, fields: Field[], onActivate: Activate): void {
  const state = states.get(overlay.root) ?? init(overlay);
  state.onActivate = onActivate;
  const next = new Set(fields.map((f) => f.el));
  for (const el of state.present) {
    if (next.has(el)) continue;
    state.icons.get(el)?.icon.remove();
    state.icons.delete(el);
    state.present.delete(el);
  }
  for (const { el, kind } of fields) {
    const entry = state.icons.get(el);
    if (entry) {
      entry.kind = kind;
      continue;
    }
    const icon = createIcon(overlay, state, el);
    overlay.root.append(icon);
    state.icons.set(el, { icon, kind });
    state.present.add(el);
  }
  positionAll(overlay, state);
}
