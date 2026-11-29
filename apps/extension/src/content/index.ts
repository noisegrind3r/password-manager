// content.js: runs in every frame of every page, in the isolated world. The page is hostile:
// nothing here trusts it, and nothing secret reaches this script (only session nonces).
import type { FieldKind } from "../page/fields";
import { isVisible } from "../page/fields";
import type { ContentRequest } from "../shared/content-messages";
import { type Field, watchFields } from "./detect";
import { closeFrame, openFrame, openFrameInfo, resizeFrame } from "./frame";
import { createOverlay, type Overlay, syncIcons } from "./icon";
import { watchSubmits } from "./submit";

const SAVE_CHECK_DELAY_MS = 1500;
const NONCE = /^[A-Za-z0-9_-]{16,128}$/;

type InlineKind = Extract<ContentRequest, { type: "openInline" }>["kind"];

const INLINE_KIND: Record<FieldKind, InlineKind> = {
  username: "login",
  password: "login",
  newPassword: "newPassword",
  otp: "otp",
};

/** http(s) pages, and about:blank/srcdoc frames that inherit their parent's origin. */
function eligible(): boolean {
  const { protocol, href } = location;
  return (
    protocol === "http:" ||
    protocol === "https:" ||
    href === "about:blank" ||
    href === "about:srcdoc"
  );
}

/** A message to the service worker; null if the extension is gone or refused. */
async function send(msg: ContentRequest): Promise<unknown> {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch {
    return null;
  }
}

function nonceOf(reply: unknown): string | null {
  if (typeof reply !== "object" || reply === null) return null;
  const { ok, nonce } = reply as { ok?: unknown; nonce?: unknown };
  return ok === true && typeof nonce === "string" && NONCE.test(nonce) ? nonce : null;
}

function start(): void {
  const isTop = window === window.top;
  let overlay: Overlay | null = null;
  let decorated = new Map<HTMLInputElement, FieldKind>();
  /** Bumped by every open request and close, so a late reply cannot open a stale frame. */
  let generation = 0;

  /** The page may remove the host element; a removed one is put back (with its shadow root). */
  const ensureOverlay = (): Overlay => {
    overlay ??= createOverlay(document);
    if (!overlay.host.isConnected) document.documentElement.append(overlay.host);
    return overlay;
  };

  /** The open list (not the save banner) and its anchor field. */
  const openList = (): { nonce: string; anchor: HTMLInputElement } | null => {
    const info = overlay ? openFrameInfo(overlay) : null;
    return info?.anchor ? { nonce: info.nonce, anchor: info.anchor } : null;
  };

  const close = () => {
    generation++;
    if (overlay) closeFrame(overlay);
  };

  const activate = async (el: HTMLInputElement, kind: FieldKind) => {
    const mine = ++generation;
    const nonce = nonceOf(await send({ type: "openInline", kind: INLINE_KIND[kind] }));
    if (mine !== generation || !nonce || !el.isConnected || !isVisible(el)) return;
    openFrame(ensureOverlay(), { anchor: el }, nonce);
  };

  const onFields = (fields: Field[]) => {
    decorated = new Map(fields.map((f) => [f.el, f.kind]));
    if (fields.length > 0) ensureOverlay();
    if (overlay) syncIcons(overlay, fields, (el, kind) => void activate(el, kind));
    const list = openList();
    if (list && !decorated.has(list.anchor)) close();
  };

  const checkPendingSave = async () => {
    const reply = (await send({ type: "pendingSave" })) as { ok?: unknown; pending?: unknown };
    if (reply?.ok !== true || reply.pending !== true) return;
    const mine = ++generation;
    const nonce = nonceOf(await send({ type: "openInline", kind: "save" }));
    if (mine !== generation || !nonce) return;
    openFrame(ensureOverlay(), { corner: "top-right" }, nonce);
  };

  // a user's click into an empty decorated field opens its list; focus alone never does
  document.addEventListener(
    "click",
    (e) => {
      const el = e.composedPath()[0];
      if (!e.isTrusted || !(el instanceof HTMLInputElement) || el.value !== "") return;
      const kind = decorated.get(el);
      if (kind && openList()?.anchor !== el) void activate(el, kind);
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.isTrusted && e.key === "Escape" && openList()) close();
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      const list = openList();
      if (!e.isTrusted || !list || !overlay) return;
      const path = e.composedPath();
      if (path.includes(overlay.host) || path.includes(list.anchor)) return;
      close();
    },
    true,
  );

  chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return;
    if (!overlay || typeof msg !== "object" || msg === null) return;
    const info = openFrameInfo(overlay);
    const m = msg as { type?: unknown; nonce?: unknown; height?: unknown };
    if (!info || typeof m.nonce !== "string" || m.nonce !== info.nonce) return;
    if (m.type === "closeInline") close();
    else if (m.type === "resizeInline" && typeof m.height === "number") {
      resizeFrame(overlay, m.height);
    }
  });

  watchFields(document, onFields);
  watchSubmits(document, (msg) => {
    void send(msg);
    if (isTop && msg.type === "submitted") {
      setTimeout(() => void checkPendingSave(), SAVE_CHECK_DELAY_MS);
    }
  });
  if (isTop) void checkPendingSave();
}

if (eligible() && document.documentElement) start();
