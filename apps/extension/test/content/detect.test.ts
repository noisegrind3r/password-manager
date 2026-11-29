import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { watchFields } from "../../src/content/detect";
import { createOverlay, syncIcons } from "../../src/content/icon";
import type { FieldKind } from "../../src/page/fields";

type Fields = { el: HTMLInputElement; kind: FieldKind }[];

let stop: (() => void) | null = null;

beforeEach(() => {
  document.body.innerHTML = "";
  for (const el of document.querySelectorAll("pm-overlay")) el.remove();
});

afterEach(() => {
  stop?.();
  stop = null;
});

function watch() {
  const calls: Fields[] = [];
  const onChange = vi.fn((fields: Fields) => {
    calls.push(fields);
  });
  stop = watchFields(document, onChange);
  return { calls, onChange, last: () => calls[calls.length - 1] ?? [] };
}

describe("watchFields", () => {
  test("the initial scan reports the login form's username and password", () => {
    document.body.innerHTML = `
      <form><input id="u" autocomplete="username"><input id="p" type="password"></form>`;
    const { last } = watch();
    expect(last().map((f) => [f.el.id, f.kind])).toEqual([
      ["u", "username"],
      ["p", "password"],
    ]);
  });

  test("a replaced password node is reported and its icon replaced", async () => {
    document.body.innerHTML = `
      <form><input id="u" autocomplete="username"><input id="p" type="password"></form>`;
    const overlay = createOverlay(document);
    const { calls, last } = watch();
    syncIcons(overlay, last(), () => {});
    const old = document.getElementById("p") as HTMLInputElement;
    const replacement = document.createElement("input");
    replacement.type = "password";
    replacement.id = "p2";
    old.replaceWith(replacement);
    const before = calls.length;
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(before), { timeout: 1000 });
    const fields = last();
    expect(fields.map((f) => f.el)).toContain(replacement);
    expect(fields.map((f) => f.el)).not.toContain(old);
    syncIcons(overlay, fields, () => {});
    expect(overlay.root.querySelectorAll("[data-pm-icon]")).toHaveLength(2);
  });

  test("a password field added later is reported within 300 ms", async () => {
    document.body.innerHTML = `<div id="app"></div>`;
    const { last } = watch();
    expect(last()).toEqual([]);
    const started = performance.now();
    const input = document.createElement("input");
    input.type = "password";
    document.getElementById("app")?.append(input);
    await vi.waitFor(() => expect(last().map((f) => f.el)).toContain(input), {
      timeout: 300,
      interval: 10,
    });
    expect(performance.now() - started).toBeLessThan(300);
  });
});
