import { beforeEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { createOverlay, syncIcons } from "../../src/content/icon";

beforeEach(() => {
  document.body.innerHTML = "";
  for (const el of document.querySelectorAll("pm-overlay")) el.remove();
});

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function icons(root: ShadowRoot): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-pm-icon]"));
}

describe("syncIcons", () => {
  test("leaves the field's markup untouched", () => {
    document.body.innerHTML = `<input id="p" type="password" class="x" style="width: 200px">`;
    const el = document.getElementById("p") as HTMLInputElement;
    const before = el.outerHTML;
    const overlay = createOverlay(document);
    syncIcons(overlay, [{ el, kind: "password" }], () => {});
    expect(el.outerHTML).toBe(before);
    expect(icons(overlay.root)).toHaveLength(1);
  });

  test("follows a field scrolled inside an inner container", async () => {
    document.body.innerHTML = `
      <div id="box" style="overflow:auto;height:100px">
        <div style="height:60px"></div>
        <input id="p" type="password">
        <div style="height:600px"></div>
      </div>`;
    const el = document.getElementById("p") as HTMLInputElement;
    const overlay = createOverlay(document);
    syncIcons(overlay, [{ el, kind: "password" }], () => {});
    const [icon] = icons(overlay.root);
    if (!icon) throw new Error("expected an icon");
    const top = icon.getBoundingClientRect().top;
    const box = document.getElementById("box") as HTMLElement;
    box.scrollTop = 50;
    box.dispatchEvent(new Event("scroll"));
    await frame();
    await frame();
    expect(icon.getBoundingClientRect().top).toBeCloseTo(top - 50, 0);
  });

  test("hides the icon of an invisible field", () => {
    document.body.innerHTML = `<input id="p" type="password" style="display:none">`;
    const el = document.getElementById("p") as HTMLInputElement;
    const overlay = createOverlay(document);
    syncIcons(overlay, [{ el, kind: "password" }], () => {});
    const [icon] = icons(overlay.root);
    expect(icon?.style.display).toBe("none");
  });

  test("the host is a pm-overlay with a closed shadow root", () => {
    const overlay = createOverlay(document);
    expect(overlay.host.localName).toBe("pm-overlay");
    expect(overlay.host.parentElement).toBe(document.documentElement);
    expect(overlay.host.shadowRoot).toBeNull();
  });

  test("a trusted pointerdown on the icon activates the field and keeps its focus", async () => {
    document.body.innerHTML = `<input id="p" type="password" style="width:200px">`;
    const el = document.getElementById("p") as HTMLInputElement;
    el.focus();
    const overlay = createOverlay(document);
    const activated: string[] = [];
    syncIcons(overlay, [{ el, kind: "password" }], (field, kind) => {
      activated.push(`${field.id}:${kind}`);
    });
    const [icon] = icons(overlay.root);
    if (!icon) throw new Error("expected an icon");
    icon.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(activated).toEqual([]);
    // the icon sits in a closed shadow root, so it is clicked by its position on the page
    const box = icon.getBoundingClientRect();
    await userEvent.click(document.documentElement, {
      position: { x: box.left + box.width / 2, y: box.top + box.height / 2 },
      force: true,
    });
    expect(activated).toEqual(["p:password"]);
    expect(document.activeElement).toBe(el);
  });
});
