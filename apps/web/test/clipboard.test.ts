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
