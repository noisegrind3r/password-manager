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
