import { findFields, isNewPassword, isVisible } from "../page/fields";
import type { ContentRequest } from "../shared/content-messages";

const DEDUPE_MS = 1000;
const MAX_LENGTH = 1000;
const BUTTONS = "button, input[type=submit], [role=button]";
type Scope = HTMLFormElement | Document;

function passwords(scope: Scope): HTMLInputElement[] {
  return Array.from(scope.querySelectorAll<HTMLInputElement>("input[type=password]")).filter(
    isVisible,
  );
}

function hasCurrentToken(el: HTMLInputElement): boolean {
  return el.autocomplete.toLowerCase().split(/\s+/).includes("current-password");
}

/** The password of a filled form, chosen with the priority of findFields. */
function pickPassword(filled: HTMLInputElement[]): HTMLInputElement | undefined {
  return filled.find(hasCurrentToken) ?? filled.find((el) => !isNewPassword(el)) ?? filled[0];
}

function usernameValue(doc: Document): string | undefined {
  const value = findFields(doc).username?.value;
  return value && value.length <= MAX_LENGTH ? value : undefined;
}

/** What a submit of `scope` reports, or null when it reports nothing. */
function messageFor(doc: Document, scope: Scope): ContentRequest | null {
  const all = passwords(scope);
  if (all.length === 0) {
    const username = usernameValue(doc);
    return username ? { type: "firstStep", username } : null;
  }
  const filled = all.filter((el) => el.value.length > 0);
  const chosen = pickPassword(filled);
  const password = chosen?.value;
  if (!password || password.length > MAX_LENGTH) return null;
  const newPassword = filled.find((el) => el !== chosen && isNewPassword(el))?.value;
  if (newPassword && newPassword.length > MAX_LENGTH) return null;
  const username = usernameValue(doc);
  return {
    type: "submitted",
    ...(username ? { username } : {}),
    password,
    ...(newPassword ? { newPassword } : {}),
  };
}

/**
 * The control a click submits with: a submit `<button>` (no type or type=submit), an
 * `input[type=submit]` or a `[role=button]`; never anything inside a `<button type="button">`
 * or `type="reset"`, such as a show-password toggle.
 */
function submitControl(target: Element | null): Element | null {
  const control = target?.closest(BUTTONS);
  if (!control) return null;
  const button = control.closest("button");
  return button && button.type !== "submit" ? null : control;
}

function scopeOf(doc: Document, el: Element): Scope {
  if (el instanceof HTMLInputElement || el instanceof HTMLButtonElement) return el.form ?? doc;
  return el.closest("form") ?? doc;
}

function origin(e: Event): Element | null {
  const target = e.composedPath()[0];
  return target instanceof Element ? target : null;
}

/**
 * Reports trusted form submits (`submitted`) and first-step logins (`firstStep`) to `send`,
 * at most one message per second. Returns a function that stops watching.
 */
export function watchSubmits(doc: Document, send: (msg: ContentRequest) => void): () => void {
  const typed = new WeakSet<HTMLInputElement>();
  let lastSent = Number.NEGATIVE_INFINITY;

  const report = (scope: Scope, only?: ContentRequest["type"]) => {
    const now = performance.now();
    if (now - lastSent < DEDUPE_MS) return;
    const msg = messageFor(doc, scope);
    if (!msg || (only && msg.type !== only)) return;
    lastSent = now;
    send(msg);
  };

  const onInput = (e: Event) => {
    const el = origin(e);
    if (e.isTrusted && el instanceof HTMLInputElement) typed.add(el);
  };
  const onSubmit = (e: Event) => {
    if (e.isTrusted && e.target instanceof HTMLFormElement) report(e.target);
  };
  const onKeydown = (e: KeyboardEvent) => {
    const el = origin(e);
    if (!e.isTrusted || e.key !== "Enter" || !(el instanceof HTMLInputElement)) return;
    const scope = scopeOf(doc, el);
    // Enter in a password field submits; Enter elsewhere counts only as a first step
    if (el.type === "password") report(scope, "submitted");
    else if (passwords(scope).length === 0) report(scope, "firstStep");
  };
  const onClick = (e: MouseEvent) => {
    const button = submitControl(origin(e));
    if (!e.isTrusted || !button) return;
    const scope = scopeOf(doc, button);
    // a click submits a login only inside a form; a first step may be any page
    if (scope === doc && passwords(doc).length > 0) return;
    report(scope);
  };
  const onPagehide = (e: Event) => {
    if (!e.isTrusted) return;
    const typedPassword = passwords(doc).find((el) => typed.has(el) && el.value.length > 0);
    if (typedPassword) {
      report(typedPassword.form ?? doc, "submitted");
      return;
    }
    const username = findFields(doc).username;
    if (username && typed.has(username)) report(username.form ?? doc, "firstStep");
  };

  const view = doc.defaultView ?? window;
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("submit", onSubmit, true);
  doc.addEventListener("keydown", onKeydown, true);
  doc.addEventListener("click", onClick, true);
  view.addEventListener("pagehide", onPagehide, true);
  return () => {
    doc.removeEventListener("input", onInput, true);
    doc.removeEventListener("submit", onSubmit, true);
    doc.removeEventListener("keydown", onKeydown, true);
    doc.removeEventListener("click", onClick, true);
    view.removeEventListener("pagehide", onPagehide, true);
  };
}
