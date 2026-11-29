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

function tokens(el: HTMLInputElement): string[] {
  return el.autocomplete.toLowerCase().split(/\s+/).filter(Boolean);
}

function inputs(root: ParentNode, selector: string): HTMLInputElement[] {
  return Array.from(root.querySelectorAll<HTMLInputElement>(selector)).filter(isVisible);
}

function hinted(root: ParentNode): HTMLInputElement | null {
  const found = inputs(root, "input").find((el) => {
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
  const password = passwords.find((el) => tokens(el).includes("current-password")) ?? passwords[0];
  if (!password) {
    const username = hinted(doc) ?? inputs(doc, USERNAME_INPUTS)[0] ?? null;
    return { username, password: null };
  }
  const scope: ParentNode = password.form ?? doc;
  let username = hinted(scope);
  if (!username) {
    const candidates = inputs(doc, USERNAME_INPUTS);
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
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) return { filled };
  const fields = findFields(document);
  const write = (el: HTMLInputElement, value: string) => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  if (fields.username && typeof values.username === "string") {
    write(fields.username, values.username);
    filled.push("username");
  }
  if (fields.password && typeof values.password === "string") {
    write(fields.password, values.password);
    filled.push("password");
  }
  fields.password?.focus();
  return { filled };
}
