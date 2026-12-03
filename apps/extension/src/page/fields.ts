// This file runs inside web pages (bundled into page.js) and must not import anything.

export type ScoutReport = {
  origin: string;
  pathname: string;
  hasUsername: boolean;
  hasPassword: boolean;
};

export function isVisible(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = getComputedStyle(el);
  if (Number(style.opacity) <= 0 || style.visibility === "hidden" || style.display === "none") {
    return false;
  }
  const doc = el.ownerDocument.documentElement;
  const left = rect.left + window.scrollX;
  const top = rect.top + window.scrollY;
  return (
    left + rect.width > 0 &&
    top + rect.height > 0 &&
    left < doc.scrollWidth &&
    top < doc.scrollHeight
  );
}

/** An input without a type attribute is a text input. */
const USERNAME_INPUTS = "input:not([type]), input[type=text], input[type=email], input[type=tel]";

const USERNAME_HINTS = ["user", "login", "email"];

/** Inputs that are search boxes, never usernames. */
export function isSearchField(el: HTMLInputElement): boolean {
  return el.type === "search" || el.closest("[role=search], search") !== null;
}

function hints(el: HTMLInputElement): string {
  return `${el.name} ${el.id} ${el.placeholder}`.toLowerCase();
}

function looksLikeUsername(el: HTMLInputElement): boolean {
  if (isSearchField(el)) return false;
  const t = tokens(el);
  if (t.includes("username") || t.includes("email") || el.type === "email") return true;
  const h = hints(el);
  return USERNAME_HINTS.some((word) => h.includes(word));
}

function tokens(el: HTMLInputElement): string[] {
  return el.autocomplete.toLowerCase().split(/\s+/).filter(Boolean);
}

function inputs(root: ParentNode, selector: string): HTMLInputElement[] {
  return Array.from(root.querySelectorAll<HTMLInputElement>(selector)).filter(isVisible);
}

function hinted(root: ParentNode): HTMLInputElement | null {
  const found = inputs(root, "input").find((el) => {
    if (isSearchField(el)) return false;
    const t = tokens(el);
    return t.includes("username") || t.includes("email");
  });
  return found ?? null;
}

export function findFields(doc: Document): {
  username: HTMLInputElement | null;
  password: HTMLInputElement | null;
} {
  const passwords = inputs(doc, "input[type=password]");
  // new-password inputs lose to any other password input; on a plain registration form every
  // password is new, so the first one still comes back and stage-4a fill keeps working
  const password =
    passwords.find((el) => tokens(el).includes("current-password")) ??
    passwords.find((el) => !isNewPassword(el)) ??
    passwords[0];
  if (!password) {
    const username = inputs(doc, USERNAME_INPUTS).find(looksLikeUsername) ?? null;
    return { username, password: null };
  }
  const scope: ParentNode = password.form ?? doc;
  let username = hinted(scope);
  if (!username) {
    const candidates = inputs(doc, USERNAME_INPUTS).filter((el) => !isSearchField(el));
    for (const el of candidates) {
      if (el.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING) username = el;
    }
  }
  return { username, password };
}

export function scout(): ScoutReport {
  const { username, password } = findFields(document);
  return {
    origin: location.origin,
    pathname: location.pathname,
    hasUsername: username !== null,
    hasPassword: password !== null,
  };
}

/** Sets the value through the native setter so framework-controlled inputs notice it. */
function write(el: HTMLInputElement, value: string): boolean {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) return false;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

export function insert(
  expected: { origin: string; pathname: string | null },
  values: { username: string | null; password: string | null },
): { filled: ("username" | "password")[] } {
  const filled: ("username" | "password")[] = [];
  if (location.origin !== expected.origin) return { filled };
  // chrome.scripting drops null object properties from args, so "no path to check" and "no value"
  // arrive as missing keys: test for strings, never for null
  if (typeof expected.pathname === "string" && location.pathname !== expected.pathname) {
    return { filled };
  }
  const fields = findFields(document);
  if (
    fields.username &&
    typeof values.username === "string" &&
    write(fields.username, values.username)
  ) {
    filled.push("username");
  }
  if (
    fields.password &&
    typeof values.password === "string" &&
    write(fields.password, values.password)
  ) {
    filled.push("password");
  }
  fields.password?.focus();
  return { filled };
}

export type FieldKind = "username" | "password" | "newPassword" | "otp";

const MAX_CLASSIFIED = 20;

/** `current…` or `old…` at the start of a word of name/id: the password in use. Placeholders are
 *  prose ("must differ from your old password") and are not trusted for this. */
const CURRENT_HINT = /(?:^|[^a-z])(?:current|old)/;
const NEW_HINTS = ["new", "confirm", "register", "signup"];

export function isNewPassword(el: HTMLInputElement): boolean {
  if (el.type !== "password") return false;
  const t = tokens(el);
  if (t.includes("new-password")) return true;
  if (t.includes("current-password")) return false;
  if (CURRENT_HINT.test(`${el.name} ${el.id}`.toLowerCase())) return false;
  const h = hints(el);
  if (NEW_HINTS.some((word) => h.includes(word))) return true;
  if (!el.form) return false;
  const all = el.form.querySelectorAll("input[type=password]");
  // current + new + confirm: the first one is the current password, not a new one
  if (all.length === 3) return all[0] !== el;
  return all.length === 2;
}

export function isOtp(el: HTMLInputElement): boolean {
  if (el.type === "password") return false;
  if (tokens(el).includes("one-time-code")) return true;
  const h = hints(el);
  const hinted = ["otp", "totp", "2fa", "mfa", "code"].some((word) => h.includes(word));
  return hinted && el.maxLength >= 6 && el.maxLength <= 8;
}

/** Every visible input the extension decorates, at most 20, in document order. */
export function classify(doc: Document): { el: HTMLInputElement; kind: FieldKind }[] {
  // one entry per element; later assignments win: newPassword > password > otp > username
  const kinds = new Map<HTMLInputElement, FieldKind>();
  const found = findFields(doc);
  if (found.username) kinds.set(found.username, "username");
  for (const el of inputs(doc, "input")) if (isOtp(el)) kinds.set(el, "otp");
  if (found.password) kinds.set(found.password, "password");
  for (const el of inputs(doc, "input[type=password]"))
    if (isNewPassword(el)) kinds.set(el, "newPassword");
  return Array.from(kinds, ([el, kind]) => ({ el, kind }))
    .sort((a, b) =>
      a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )
    .slice(0, MAX_CLASSIFIED);
}

/** New-password inputs of the form containing the first one (or the document). */
export function findNewPasswordFields(doc: Document): HTMLInputElement[] {
  const all = inputs(doc, "input[type=password]").filter(isNewPassword);
  const first = all[0];
  if (!first) return [];
  return all.filter((el) => el.form === first.form);
}

export function findOtpField(doc: Document): HTMLInputElement | null {
  return inputs(doc, "input").find(isOtp) ?? null;
}

export function insertNewPassword(
  expected: { origin: string },
  password: string,
): { filled: number } {
  if (location.origin !== expected.origin) return { filled: 0 };
  let filled = 0;
  for (const el of findNewPasswordFields(document)) if (write(el, password)) filled++;
  return { filled };
}

export function insertOtp(expected: { origin: string }, code: string): { filled: boolean } {
  if (location.origin !== expected.origin) return { filled: false };
  const el = findOtpField(document);
  return { filled: el ? write(el, code) : false };
}
