import { describe, expect, test, vi } from "vitest";
import { route } from "../src/background/router";

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
globalThis.chrome = {
  runtime: { id: EXT_ID, getURL: (p: string) => `chrome-extension://${EXT_ID}/${p}` },
} as unknown as typeof chrome;

describe("route", () => {
  const controller = { handle: vi.fn(async () => ({ ok: true, password: "secret" })) };
  test("a page context cannot reveal a password", async () => {
    const answer = await route(
      { type: "reveal", id: "x" },
      { id: EXT_ID, url: "https://evil.example/" },
      controller as never,
    );
    expect(answer).toEqual({ ok: false, error: "forbidden" });
    expect(controller.handle).not.toHaveBeenCalled();
  });
  test("malformed messages are forbidden; good ones reach the controller", async () => {
    const popup = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` };
    expect(await route({ type: "reveal" }, popup, controller as never)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await route({ type: "reveal", id: "x" }, popup, controller as never)).toEqual({
      ok: true,
      password: "secret",
    });
  });
  test("thrown errors become codes, never messages", async () => {
    const failing = {
      handle: vi.fn(async () => {
        throw new Error("contains secret");
      }),
    };
    const popup = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` };
    expect(await route({ type: "lock" }, popup, failing as never)).toEqual({
      ok: false,
      error: "unknown",
    });
  });
});

describe("route content scripts", () => {
  const content = {
    id: EXT_ID,
    url: "https://site.test/login",
    origin: "https://site.test",
    tab: { id: 3 } as chrome.tabs.Tab,
    frameId: 0,
    documentId: "DOC",
  };
  const popup = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` };
  const submitted = { type: "submitted", username: "alice", password: "pw" };

  function controller() {
    return {
      handle: vi.fn(async () => ({ ok: true })),
      handleContent: vi.fn(async () => ({ ok: true })),
    };
  }

  test("a valid content message reaches handleContent with the verified sender", async () => {
    const c = controller();
    expect(await route(submitted, content, c as never)).toEqual({ ok: true });
    expect(c.handleContent).toHaveBeenCalledWith(submitted, {
      tabId: 3,
      frameId: 0,
      documentId: "DOC",
      url: "https://site.test/login",
      origin: "https://site.test",
    });
    expect(c.handle).not.toHaveBeenCalled();
  });

  test("a content script cannot send trusted requests; values are not logged", async () => {
    const c = controller();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await route({ type: "reveal", id: "x" }, content, c as never)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(await route({ type: "submitted", password: "" }, content, c as never)).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(warn).toHaveBeenCalledWith("rejected content message", "reveal");
    expect(JSON.stringify(warn.mock.calls)).not.toContain('x"');
    warn.mockRestore();
    expect(c.handleContent).not.toHaveBeenCalled();
    expect(c.handle).not.toHaveBeenCalled();
  });

  test("an extension page sending a content message is forbidden", async () => {
    const c = controller();
    expect(await route(submitted, popup, c as never)).toEqual({ ok: false, error: "forbidden" });
    expect(c.handleContent).not.toHaveBeenCalled();
  });

  test("trusted requests get the sender passed through", async () => {
    const c = controller();
    await route({ type: "lock" }, popup, c as never);
    expect(c.handle).toHaveBeenCalledWith({ type: "lock" }, popup);
  });

  test("the E2E recorder sees content replies only while it is an array", async () => {
    const g = globalThis as { pmRecord?: string[] | null };
    const c = controller();
    c.handleContent.mockResolvedValue({ ok: true, nonce: "N" } as never);
    try {
      g.pmRecord = null;
      await route(submitted, content, c as never);
      g.pmRecord = [];
      await route(submitted, content, c as never);
      await route({ type: "lock" }, popup, c as never);
      expect(g.pmRecord).toEqual([JSON.stringify({ ok: true, nonce: "N" })]);
    } finally {
      delete g.pmRecord;
    }
  });
});
