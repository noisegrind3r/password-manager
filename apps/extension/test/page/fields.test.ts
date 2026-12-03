import { beforeEach, describe, expect, test } from "vitest";
import {
  classify,
  findFields,
  findNewPasswordFields,
  insert,
  insertNewPassword,
  insertOtp,
  isOtp,
  isVisible,
  scout,
} from "../../src/page/fields";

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

describe("classify and new page functions", () => {
  test("a placeholder mentioning the old password does not make a new field current", () => {
    document.body.innerHTML = `<form><input type="email" name="email">
      <input type="password" name="password" placeholder="Must differ from your old password">
      <input type="password" name="confirm"></form>`;
    expect(classify(document).map((f) => f.kind)).toEqual([
      "username",
      "newPassword",
      "newPassword",
    ]);
  });
  test("registration form: two new-password inputs, no current password", () => {
    document.body.innerHTML = `<form><input type="email" name="email">
      <input type="password" name="password" autocomplete="new-password">
      <input type="password" name="confirm"></form>`;
    expect(classify(document).map((f) => f.kind)).toEqual([
      "username",
      "newPassword",
      "newPassword",
    ]);
  });
  test("change password: current + two new", () => {
    document.body.innerHTML = `<form><input type="password" autocomplete="current-password" name="cur">
      <input type="password" name="new1" autocomplete="new-password"><input type="password" name="new2" autocomplete="new-password"></form>`;
    expect(classify(document).map((f) => f.kind)).toEqual([
      "password",
      "newPassword",
      "newPassword",
    ]);
    expect(findFields(document).password?.name).toBe("cur");
  });
  test("change password without autocomplete tokens: the first of three is the current one", () => {
    document.body.innerHTML = `<form><input type="password" name="pass1">
      <input type="password" name="pass2"><input type="password" name="pass3"></form>`;
    expect(classify(document).map((f) => [f.el.name, f.kind])).toEqual([
      ["pass1", "password"],
      ["pass2", "newPassword"],
      ["pass3", "newPassword"],
    ]);
    expect(findFields(document).password?.name).toBe("pass1");
    expect(findNewPasswordFields(document).map((el) => el.name)).toEqual(["pass2", "pass3"]);
  });
  test("current/old hints are never new; a new hint on the first of three still is", () => {
    const kinds = () => classify(document).map((f) => [f.el.name || f.el.id, f.kind]);
    document.body.innerHTML = `<form><input type="password" name="old_password">
      <input type="password" name="password"><input type="password" name="password2"></form>`;
    expect(kinds()).toEqual([
      ["old_password", "password"],
      ["password", "newPassword"],
      ["password2", "newPassword"],
    ]);
    document.body.innerHTML = `<form><input type="password" name="new_password">
      <input type="password" name="confirm"><input type="password" id="currentPassword"></form>`;
    expect(kinds()).toEqual([
      ["new_password", "newPassword"],
      ["confirm", "newPassword"],
      ["currentPassword", "password"],
    ]);
  });
  test("findNewPasswordFields: a formless field does not pull in another form's fields", () => {
    document.body.innerHTML = `<input type="password" name="lone" autocomplete="new-password">
      <form><input type="password" name="f1" autocomplete="new-password">
      <input type="password" name="f2" autocomplete="new-password"></form>`;
    expect(findNewPasswordFields(document).map((el) => el.name)).toEqual(["lone"]);
  });
  test("otp by autocomplete and by hint+maxlength; a long 'code' field is not otp", () => {
    document.body.innerHTML = `<input autocomplete="one-time-code" name="a"><input name="totp" maxlength="6">
      <input name="promo_code" maxlength="20">`;
    expect(
      classify(document)
        .filter((f) => f.kind === "otp")
        .map((f) => f.el.name),
    ).toEqual(["a", "totp"]);
    expect(isOtp(document.querySelector<HTMLInputElement>("[name=totp]") as HTMLInputElement)).toBe(
      true,
    );
    expect(
      isOtp(document.querySelector<HTMLInputElement>("[name=promo_code]") as HTMLInputElement),
    ).toBe(false);
  });
  test("classify caps at 20", () => {
    document.body.innerHTML = Array.from(
      { length: 30 },
      (_, i) => `<input autocomplete="one-time-code" name="o${i}">`,
    ).join("");
    expect(classify(document).length).toBe(20);
  });
  test("insertNewPassword fills both new fields and fires input events", () => {
    document.body.innerHTML = `<form><input type="password" autocomplete="new-password"><input type="password" autocomplete="new-password"></form>`;
    const seen: string[] = [];
    document.addEventListener("input", (e) => seen.push((e.target as HTMLInputElement).value));
    expect(insertNewPassword({ origin: location.origin }, "G3n!")).toEqual({ filled: 2 });
    expect(seen).toEqual(["G3n!", "G3n!"]);
  });
  test("insertNewPassword refuses another origin", () => {
    document.body.innerHTML = `<input type="password" autocomplete="new-password">`;
    expect(insertNewPassword({ origin: "https://evil.example" }, "x")).toEqual({ filled: 0 });
  });
  test("insertOtp", () => {
    document.body.innerHTML = `<input autocomplete="one-time-code">`;
    expect(insertOtp({ origin: location.origin }, "123456")).toEqual({ filled: true });
    expect((document.querySelector("input") as HTMLInputElement).value).toBe("123456");
  });
});
