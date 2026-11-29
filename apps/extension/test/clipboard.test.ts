import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type ClipboardApi, createClipboard } from "../src/background/clipboard";

function setup(opts: { contexts?: unknown[]; reply?: unknown; createError?: Error } = {}) {
  const sent: Record<string, unknown>[] = [];
  let created = false;
  const api = {
    offscreen: {
      createDocument: vi.fn(async () => {
        if (opts.createError) throw opts.createError;
        created = true;
      }),
      closeDocument: vi.fn(async () => {}),
    },
    runtime: {
      getContexts: vi.fn(async () => (created ? [{}] : (opts.contexts ?? []))),
      sendMessage: vi.fn(async (m: Record<string, unknown>) => {
        sent.push(m);
        return "reply" in opts ? opts.reply : { ok: true };
      }),
    },
  } as unknown as ClipboardApi;
  return { api, sent, clipboard: createClipboard(api) };
}

describe("createClipboard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const BASE = 1_700_000_000_000 * 1000;
  test("creates the document once, numbers copies and asks for a 30 s clear", async () => {
    const { api, sent, clipboard } = setup();
    await Promise.all([clipboard.copy("a"), clipboard.copy("b")]);
    expect(api.offscreen.createDocument).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      { target: "offscreen", type: "copy", text: "a", seq: BASE, clearAfterMs: 30_000 },
      { target: "offscreen", type: "copy", text: "b", seq: BASE + 1, clearAfterMs: 30_000 },
    ]);
  });
  test("done closes only for the latest copy", async () => {
    const { api, clipboard } = setup({ contexts: [{}] });
    await clipboard.copy("a");
    await clipboard.copy("b");
    await clipboard.done(BASE);
    expect(api.offscreen.closeDocument).not.toHaveBeenCalled();
    await clipboard.done(BASE + 1);
    expect(api.offscreen.closeDocument).toHaveBeenCalledTimes(1);
  });
  test("done after a worker restart still closes the document, a stale one never does", async () => {
    const first = setup({ contexts: [{}] });
    await first.clipboard.copy("a");
    const restarted = setup({ contexts: [{}] });
    await restarted.clipboard.done(BASE);
    expect(restarted.api.offscreen.closeDocument).toHaveBeenCalledTimes(1);
    vi.setSystemTime(1_700_000_005_000);
    await restarted.clipboard.copy("b");
    await restarted.clipboard.done(BASE);
    expect(restarted.api.offscreen.closeDocument).toHaveBeenCalledTimes(1);
  });
  test("a failed copy rolls the sequence back so the earlier done still matches", async () => {
    const { api, clipboard } = setup({ contexts: [{}] });
    await clipboard.copy("a");
    (api.runtime.sendMessage as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ok: false });
    await expect(clipboard.copy("b")).rejects.toThrow();
    await clipboard.done(BASE);
    expect(api.offscreen.closeDocument).toHaveBeenCalledTimes(1);
  });
  test("a failed offscreen reply throws", async () => {
    await expect(
      setup({ contexts: [{}], reply: { ok: false } }).clipboard.copy("a"),
    ).rejects.toThrow();
    await expect(setup({ contexts: [{}], reply: undefined }).clipboard.copy("a")).rejects.toThrow();
  });
  test("the single-document error counts as success, other errors do not", async () => {
    const ok = setup({
      createError: new Error("Only a single offscreen document may be created."),
    });
    await expect(ok.clipboard.copy("a")).resolves.toBeUndefined();
    const bad = setup({ createError: new Error("boom") });
    await expect(bad.clipboard.copy("a")).rejects.toThrow("boom");
  });
});
