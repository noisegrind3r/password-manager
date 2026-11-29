import { beforeEach, describe, expect, test } from "vitest";
import { findFields, insert, isVisible, scout } from "../../src/page/fields";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("findFields", () => {
  test("picks the visible password and the username in the same form", () => {
    document.body.innerHTML = `
      <form><input id="u" type="text" autocomplete="username"><input id="p" type="password"></form>`;
    const f = findFields(document);
    expect(f.username?.id).toBe("u");
    expect(f.password?.id).toBe("p");
  });
  test("skips hidden, transparent, disabled and readonly fields", () => {
    document.body.innerHTML = `
      <input id="h" type="password" style="display:none">
      <input id="o" type="password" style="opacity:0">
      <input id="d" type="password" disabled>
      <input id="r" type="password" readonly>
      <input id="v" type="password">`;
    expect(findFields(document).password?.id).toBe("v");
    expect(isVisible(document.getElementById("o") as HTMLInputElement)).toBe(false);
  });
  test("prefers current-password and falls back to the preceding text field for the username", () => {
    document.body.innerHTML = `
      <input id="name" type="text"><input id="new" type="password" autocomplete="new-password">
      <input id="cur" type="password" autocomplete="current-password">`;
    const f = findFields(document);
    expect(f.password?.id).toBe("cur");
    expect(f.username?.id).toBe("name");
  });
  test("an input without a type attribute is the username when nothing hints at it", () => {
    document.body.innerHTML = `<input id="l" name="login"><input id="p" type="password">`;
    const f = findFields(document);
    expect(f.username?.id).toBe("l");
    expect(f.password?.id).toBe("p");
  });
  test("a username-only step finds the email field", () => {
    document.body.innerHTML = `<input id="e" type="email">`;
    expect(findFields(document)).toEqual({
      username: document.getElementById("e"),
      password: null,
    });
  });
});

describe("insert", () => {
  test("writes through the native setter, fires input and change, and checks the origin", () => {
    document.body.innerHTML = `<form><input id="u" type="text"><input id="p" type="password"></form>`;
    const seen: string[] = [];
    document.getElementById("u")?.addEventListener("input", () => seen.push("u:input"));
    document.getElementById("p")?.addEventListener("change", () => seen.push("p:change"));
    const wrong = insert(
      { origin: "https://evil.example", pathname: null },
      { username: "a", password: "b" },
    );
    expect(wrong.filled).toEqual([]);
    const ok = insert(
      { origin: location.origin, pathname: null },
      { username: "alice", password: "pw" },
    );
    expect(ok.filled).toEqual(["username", "password"]);
    expect((document.getElementById("u") as HTMLInputElement).value).toBe("alice");
    expect((document.getElementById("p") as HTMLInputElement).value).toBe("pw");
    expect(seen).toEqual(["u:input", "p:change"]);
    expect(document.activeElement?.id).toBe("p");
    expect(scout()).toMatchObject({
      origin: location.origin,
      hasUsername: true,
      hasPassword: true,
    });
  });
  test("copes with null properties arriving as missing keys (chrome.scripting args)", () => {
    document.body.innerHTML = `<form><input id="u" type="text"><input id="p" type="password"></form>`;
    const expected = { origin: location.origin } as { origin: string; pathname: string | null };
    const values = { password: "pw" } as { username: string | null; password: string | null };
    expect(insert(expected, values).filled).toEqual(["password"]);
    expect((document.getElementById("u") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("p") as HTMLInputElement).value).toBe("pw");
  });
  test("refuses a different path for exact records", () => {
    document.body.innerHTML = `<input type="password">`;
    expect(
      insert({ origin: location.origin, pathname: "/not-here" }, { username: null, password: "x" })
        .filled,
    ).toEqual([]);
  });
});

test("a header search box is never the username on a page without a password", () => {
  document.body.innerHTML = `
    <header role="search"><input type="text" name="q"></header>
    <search><input type="text" name="q2"></search>
    <input type="search" name="q3">
    <input type="text" name="comment">`;
  expect(findFields(document)).toEqual({ username: null, password: null });
});

test("a hinted input is the username on a page without a password", () => {
  document.body.innerHTML = `<input type="text" name="q"><input type="text" name="login">`;
  expect(findFields(document).username?.name).toBe("login");
});

test("type=email counts without hints", () => {
  document.body.innerHTML = `<input type="text" name="q"><input type="email" name="x">`;
  expect(findFields(document).username?.type).toBe("email");
});
