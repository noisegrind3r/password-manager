import { expect, test, vi } from "vitest";
import { createClipboard } from "../src/lib/clipboard";

test("clears the clipboard after the delay", async () => {
  vi.useFakeTimers();
  const writes: string[] = [];
  const clipboard = createClipboard({ writeText: async (t: string) => void writes.push(t) });
  await clipboard.copy("secret");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(writes).toEqual(["secret", ""]);
  vi.useRealTimers();
});

test("clipboard: a newer copy is not cleared by an older timer", async () => {
  vi.useFakeTimers();
  const writes: string[] = [];
  const clipboard = createClipboard({ writeText: async (t: string) => void writes.push(t) });
  await clipboard.copy("first");
  await vi.advanceTimersByTimeAsync(20_000);
  await clipboard.copy("second");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(writes).toEqual(["first", "second"]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(writes).toEqual(["first", "second", ""]);
  vi.useRealTimers();
});

function focusEnv() {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  return { win, doc, env: () => ({ window: win, document: doc }) };
}

test("a clear rejected in an unfocused tab is retried on the next focus", async () => {
  vi.useFakeTimers();
  const writes: string[] = [];
  let focused = true;
  const { win, doc, env } = focusEnv();
  const clipboard = createClipboard(
    {
      writeText: async (t: string) => {
        if (!focused) throw new Error("Document is not focused");
        writes.push(t);
      },
    },
    undefined,
    undefined,
    env,
  );
  await clipboard.copy("secret");
  focused = false;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(writes).toEqual(["secret"]);
  focused = true;
  doc.visibilityState = "visible";
  win.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(writes).toEqual(["secret", ""]);
  win.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(0);
  expect(writes).toEqual(["secret", ""]);
  vi.useRealTimers();
});

test("a newer copy cancels a pending clear", async () => {
  vi.useFakeTimers();
  const writes: string[] = [];
  let focused = true;
  const f = focusEnv();
  const clipboard = createClipboard(
    {
      writeText: async (t: string) => {
        if (!focused) throw new Error("Document is not focused");
        writes.push(t);
      },
    },
    undefined,
    undefined,
    f.env,
  );
  await clipboard.copy("first");
  focused = false;
  await vi.advanceTimersByTimeAsync(30_000);
  focused = true;
  await clipboard.copy("second");
  f.doc.visibilityState = "visible";
  f.doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(writes).toEqual(["first", "second"]);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(writes).toEqual(["first", "second", ""]);
  vi.useRealTimers();
});
