import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { send } from "../src/shared/send";

type Handler = (request: unknown) => Promise<unknown>;

function stubChrome(sendMessage: Handler) {
  vi.stubGlobal("chrome", { runtime: { sendMessage } });
}

describe("send", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("returns the worker's reply", async () => {
    const sendMessage = vi.fn(async () => ({ ok: true, state: { view: "setup" } }));
    stubChrome(sendMessage);
    await expect(send({ type: "getState" })).resolves.toEqual({
      ok: true,
      state: { view: "setup" },
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  test("retries once after 200 ms when the worker does not answer", async () => {
    const sendMessage = vi
      .fn<Handler>()
      .mockRejectedValueOnce(new Error("Receiving end does not exist"))
      .mockResolvedValueOnce({ ok: true });
    stubChrome(sendMessage);
    const pending = send({ type: "getState" });
    await vi.advanceTimersByTimeAsync(199);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ ok: true });
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  test("an undefined reply twice gives the unknown error", async () => {
    const sendMessage = vi.fn<Handler>().mockResolvedValue(undefined);
    stubChrome(sendMessage);
    const pending = send({ type: "getSettings" });
    await vi.advanceTimersByTimeAsync(200);
    await expect(pending).resolves.toEqual({ ok: false, error: "unknown" });
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  test("a mutating request is sent once, even when no answer comes", async () => {
    const sendMessage = vi.fn<Handler>().mockRejectedValue(new Error("gone"));
    stubChrome(sendMessage);
    const pending = send({ type: "lock" });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({ ok: false, error: "unknown" });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});
