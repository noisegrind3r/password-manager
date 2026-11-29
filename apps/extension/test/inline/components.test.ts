import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { InlineContext } from "../../src/background/controller";
import { App } from "../../src/inline/App";
import { OtpList } from "../../src/inline/OtpList";
import { SaveBanner } from "../../src/inline/SaveBanner";

const NONCE = "N".repeat(22);
type SaveContext = Extract<InlineContext, { kind: "save" }>;

let root: Root | null = null;
let container: HTMLDivElement;
let replies: (request: { type: string }) => unknown;
const sent: { type: string; decision?: string }[] = [];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sent.length = 0;
  replies = () => ({ ok: true });
  container = document.createElement("div");
  document.body.append(container);
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      sendMessage: async (request: { type: string; decision?: string }) => {
        sent.push(request);
        return replies(request);
      },
    },
    storage: { onChanged: { addListener: () => {}, removeListener: () => {} } },
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  vi.useRealTimers();
});

function render(element: ReturnType<typeof createElement>) {
  root = createRoot(container);
  act(() => root?.render(element));
}

const types = () => sent.map((r) => (r.decision ? `${r.type}:${r.decision}` : r.type));

describe("inline UI", () => {
  test("the «not saved» banner also dismisses itself after 30 s", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const context: SaveContext = {
      ok: true,
      kind: "save",
      state: "locked",
      save: { blocked: "locked" },
    };
    render(createElement(SaveBanner, { nonce: NONCE, context, guard: () => true }));
    expect(container.textContent).toContain("Пароль не сохранён: хранилище заблокировано");
    act(() => vi.advanceTimersByTime(29_999));
    expect(types()).toEqual([]);
    act(() => vi.advanceTimersByTime(1));
    expect(types()).toEqual(["inlineSave:dismiss"]);
  });

  test("an OTP list without codes says there are no records", () => {
    render(createElement(OtpList, { nonce: NONCE, codes: [], guard: () => true, onExpire() {} }));
    expect(container.textContent).toBe("Нет записей для этого сайта");
  });

  test("Esc inside the frame closes a list but not the save banner", async () => {
    const press = () =>
      act(() => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      });

    replies = (request) =>
      request.type === "inlineContext"
        ? ({
            ok: true,
            kind: "save",
            state: "unlocked",
            save: { plan: "save", host: "a.test", name: null, username: "alice" },
          } satisfies SaveContext)
        : { ok: true };
    render(createElement(App, { nonce: NONCE }));
    await vi.waitFor(() => expect(container.textContent).toContain("Сохранить пароль для a.test?"));
    press();
    expect(types()).not.toContain("inlineClose");
    act(() => root?.unmount());
    root = null;

    sent.length = 0;
    replies = (request) =>
      request.type === "inlineContext"
        ? {
            ok: true,
            kind: "login",
            state: "unlocked",
            online: true,
            domain: "a.test",
            groups: { thisSite: [], sameDomain: [] },
          }
        : { ok: true };
    render(createElement(App, { nonce: NONCE }));
    await vi.waitFor(() => expect(container.textContent).toContain("Нет записей для этого сайта"));
    press();
    expect(types()).toContain("inlineClose");
  });
});
