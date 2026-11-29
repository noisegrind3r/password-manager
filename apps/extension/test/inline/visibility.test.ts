import { afterEach, describe, expect, test } from "vitest";
import { createClickGuard } from "../../src/inline/visibility";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let dispose: (() => void) | null = null;
afterEach(() => {
  dispose?.();
  dispose = null;
  document.documentElement.style.opacity = "";
  document.body.innerHTML = "";
});

function mount() {
  document.body.innerHTML = `<button id="b" style="width:100px;height:30px">go</button>`;
  const target = document.getElementById("b") as HTMLElement;
  const guard = createClickGuard(target);
  dispose = guard.dispose;
  return guard;
}

describe("createClickGuard", () => {
  test("is false at once and true after the hold", async () => {
    const guard = mount();
    expect(guard.allowed()).toBe(false);
    await wait(900);
    expect(guard.allowed()).toBe(true);
  });

  test("stays false while the document is translucent", async () => {
    document.documentElement.style.opacity = "0.5";
    const guard = mount();
    await wait(900);
    expect(guard.allowed()).toBe(false);
  });

  test("hidden and visible again restarts the hold", async () => {
    const guard = mount();
    await wait(900);
    expect(guard.allowed()).toBe(true);
    document.documentElement.style.opacity = "0.5";
    await wait(400);
    expect(guard.allowed()).toBe(false);
    document.documentElement.style.opacity = "";
    await wait(350); // observed again, but the 500 ms hold has not passed
    expect(guard.allowed()).toBe(false);
    await wait(700);
    expect(guard.allowed()).toBe(true);
  });
});
