import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CLEAR_SENTINEL, createOffscreenHandler, RETRY_AFTER_MS } from "../src/offscreen/clipboard";

const copy = (text: string, seq: number, clearAfterMs = 30_000) => ({
  target: "offscreen",
  type: "copy",
  text,
  seq,
  clearAfterMs,
});
const own = { id: "me" };

describe("offscreen handler", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function setup(write = vi.fn(async (_t: string) => {})) {
    const send = vi.fn(async (_m: unknown) => {});
    return { write, send, handle: createOffscreenHandler({ runtimeId: "me", write, send }) };
  }

  test("a new copy replaces the timer; the clear writes the sentinel, then reports its seq", async () => {
    const { write, send, handle } = setup();
    await handle(copy("one", 1), own);
    await vi.advanceTimersByTimeAsync(20_000);
    await handle(copy("two", 2), own);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(write).toHaveBeenCalledTimes(2); // nothing cleared yet
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(write).toHaveBeenLastCalledWith(CLEAR_SENTINEL);
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: "offscreenDone", seq: 2 });
  });
  test("a failed clear is retried once and never reported", async () => {
    const write = vi.fn(async (t: string) => {
      if (t === CLEAR_SENTINEL) throw new Error("no");
    });
    const { send, handle } = setup(write);
    await handle(copy("x", 1), own);
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(RETRY_AFTER_MS);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(write.mock.calls.filter(([t]) => t === CLEAR_SENTINEL)).toHaveLength(2);
    expect(send).not.toHaveBeenCalled();
  });
  test("a retry that succeeds reports done", async () => {
    let fail = true;
    const write = vi.fn(async (t: string) => {
      if (t === CLEAR_SENTINEL && fail) {
        fail = false;
        throw new Error("no");
      }
    });
    const { send, handle } = setup(write);
    await handle(copy("x", 4), own);
    await vi.advanceTimersByTimeAsync(30_000 + RETRY_AFTER_MS);
    expect(send).toHaveBeenCalledWith({ type: "offscreenDone", seq: 4 });
  });
  test("a failed write answers ok:false and keeps the earlier timer", async () => {
    const write = vi.fn(async (t: string) => {
      if (t === "bad") throw new Error("no");
    });
    const { send, handle } = setup(write);
    await handle(copy("good", 1), own);
    expect(await handle(copy("bad", 2), own)).toEqual({ ok: false });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(send).toHaveBeenCalledWith({ type: "offscreenDone", seq: 1 });
  });
  test("ignores foreign senders, senders with a tab and other messages", () => {
    const { write, handle } = setup();
    expect(handle(copy("x", 1), { id: "other" })).toBeNull();
    expect(handle(copy("x", 1), { id: "me", tab: { id: 1 } })).toBeNull();
    expect(handle({ type: "copy", text: "x" }, own)).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});
