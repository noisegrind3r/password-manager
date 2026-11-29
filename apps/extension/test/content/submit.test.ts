import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { watchSubmits } from "../../src/content/submit";
import type { ContentRequest } from "../../src/shared/content-messages";

let stop: (() => void) | null = null;

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  stop?.();
  stop = null;
});

/** Renders the markup with every form's navigation cancelled, and starts watching. */
function setup(html: string) {
  document.body.innerHTML = html;
  for (const form of document.forms) {
    form.addEventListener("submit", (e) => e.preventDefault());
  }
  const sent: ContentRequest[] = [];
  stop = watchSubmits(document, (msg) => {
    sent.push(msg);
  });
  return sent;
}

const input = (id: string) => document.getElementById(id) as HTMLInputElement;
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const LOGIN = `
  <form>
    <input id="u" autocomplete="username">
    <input id="p" type="password">
    <button id="go" type="submit">Sign in</button>
  </form>`;

describe("watchSubmits", () => {
  test("typing a login and pressing Enter sends one submitted with both values", async () => {
    const sent = setup(LOGIN);
    await userEvent.type(input("u"), "alice");
    await userEvent.type(input("p"), "s3cret");
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(sent).toEqual([{ type: "submitted", username: "alice", password: "s3cret" }]);
  });

  test("untrusted submit and Enter events send nothing", async () => {
    const sent = setup(LOGIN);
    input("u").value = "alice";
    input("p").value = "s3cret";
    document.forms[0]?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    input("p").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    expect(sent).toEqual([]);
  });

  test("a registration form sends the new password", async () => {
    const sent = setup(`
      <form>
        <input id="e" type="email" name="email">
        <input id="n1" type="password" autocomplete="new-password">
        <input id="n2" type="password" autocomplete="new-password">
        <button id="go" type="submit">Register</button>
      </form>`);
    await userEvent.type(input("e"), "bob@example.com");
    await userEvent.type(input("n1"), "fresh-pass");
    await userEvent.type(input("n2"), "fresh-pass");
    await userEvent.click(document.getElementById("go") as HTMLElement);
    await settle();
    expect(sent).toEqual([
      {
        type: "submitted",
        username: "bob@example.com",
        password: "fresh-pass",
        newPassword: "fresh-pass",
      },
    ]);
  });

  test("a change form without autocomplete tokens sends the old password and the new one", async () => {
    const sent = setup(`
      <form>
        <input id="c" type="password" name="pass1">
        <input id="n1" type="password" name="pass2">
        <input id="n2" type="password" name="pass3">
        <button id="go" type="submit">Change</button>
      </form>`);
    await userEvent.type(input("c"), "old-pass");
    await userEvent.type(input("n1"), "new-pass");
    await userEvent.type(input("n2"), "new-pass");
    await userEvent.click(document.getElementById("go") as HTMLElement);
    await settle();
    expect(sent).toEqual([{ type: "submitted", password: "old-pass", newPassword: "new-pass" }]);
  });

  test("a filled login on a page without a password field sends firstStep on Enter", async () => {
    const sent = setup(`<div><input id="e" type="email"></div>`);
    await userEvent.type(input("e"), "carol@example.com");
    await userEvent.keyboard("{Enter}");
    await settle();
    expect(sent).toEqual([{ type: "firstStep", username: "carol@example.com" }]);
  });

  test("a click and the submit it causes send one message", async () => {
    const sent = setup(LOGIN);
    await userEvent.type(input("u"), "alice");
    await userEvent.type(input("p"), "s3cret");
    const submits = vi.fn();
    document.forms[0]?.addEventListener("submit", submits);
    await userEvent.click(document.getElementById("go") as HTMLElement);
    await settle();
    expect(submits).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  test("a type=button click is not a submit; the submit button still is", async () => {
    const sent = setup(`
      <form>
        <input id="u" autocomplete="username">
        <input id="p" type="password">
        <button id="eye" type="button">Show</button>
        <button id="go">Sign in</button>
      </form>`);
    await userEvent.type(input("u"), "alice");
    await userEvent.type(input("p"), "s3cret");
    await userEvent.click(document.getElementById("eye") as HTMLElement);
    await settle();
    expect(sent).toEqual([]);
    await userEvent.click(document.getElementById("go") as HTMLElement);
    await settle();
    expect(sent).toEqual([{ type: "submitted", username: "alice", password: "s3cret" }]);
  });

  test("an empty password sends nothing", async () => {
    const sent = setup(LOGIN);
    await userEvent.type(input("u"), "alice");
    await userEvent.click(document.getElementById("go") as HTMLElement);
    await settle();
    expect(sent).toEqual([]);
  });
});
