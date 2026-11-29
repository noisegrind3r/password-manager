import { describe, expect, test, vi } from "vitest";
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
  test("creates the document once, numbers copies and asks for a 30 s clear", async () => {
    const { api, sent, clipboard } = setup();
    await Promise.all([clipboard.copy("a"), clipboard.copy("b")]);
    expect(api.offscreen.createDocument).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      { target: "offscreen", type: "copy", text: "a", seq: 1, clearAfterMs: 30_000 },
      { target: "offscreen", type: "copy", text: "b", seq: 2, clearAfterMs: 30_000 },
    ]);
  });
  test("done closes only for the latest copy", async () => {
    const { api, clipboard } = setup({ contexts: [{}] });
    await clipboard.copy("a");
    await clipboard.copy("b");
    await clipboard.done(1);
    expect(api.offscreen.closeDocument).not.toHaveBeenCalled();
    await clipboard.done(2);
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
