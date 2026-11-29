import { describe, expect, test } from "vitest";
import type { ItemPayload } from "../src/payload";
import { newLoginPayload, planSave, sameUsername, saveUri } from "../src/save-plan";

function login(
  id: string,
  uri: string,
  username: string,
  password: string,
  match: "domain" | "host" = "domain",
) {
  const payload: ItemPayload = {
    schemaVersion: 1,
    type: "login",
    name: id,
    favorite: false,
    login: { username, password, uris: [{ uri, match }] },
    passwordHistory: [],
  };
  return { id, payload };
}
const page = "https://app.site.com/login?next=/x#top";

describe("planSave", () => {
  test("same username and password -> none", () => {
    const items = [login("a", "https://app.site.com", "Alice@Site.com", "pw")];
    expect(
      planSave({ pageUrl: page, username: " alice@site.com ", password: "pw", items, draft: null }),
    ).toEqual({ kind: "none" });
  });
  test("same username, new password -> update the first ranked", () => {
    const items = [
      login("b", "https://app.site.com", "alice", "old"),
      login("c", "https://app.site.com", "alice", "older"),
    ];
    const plan = planSave({
      pageUrl: page,
      username: "alice",
      password: "new",
      items,
      draft: null,
    });
    expect(plan.kind).toBe("update");
  });
  test("a record only on the same domain (other host) is not updated", () => {
    const items = [login("d", "https://other.site.com", "alice", "old")];
    expect(
      planSave({ pageUrl: page, username: "alice", password: "new", items, draft: null }),
    ).toEqual({ kind: "save" });
  });
  test("no username and exactly one record on this site: other password -> update", () => {
    const items = [login("e", "https://app.site.com", "alice", "old")];
    expect(
      planSave({ pageUrl: page, username: null, password: "new", items, draft: null }),
    ).toEqual({ kind: "update", id: "e" });
  });
  test("no username and exactly one record with the same password -> none", () => {
    const items = [login("e", "https://app.site.com", "alice", "pw")];
    expect(planSave({ pageUrl: page, username: null, password: "pw", items, draft: null })).toEqual(
      { kind: "none" },
    );
  });
  test("no username and two records -> save", () => {
    const items = [
      login("e", "https://app.site.com", "a", "1"),
      login("f", "https://app.site.com", "b", "2"),
    ];
    expect(planSave({ pageUrl: page, username: null, password: "3", items, draft: null })).toEqual({
      kind: "save",
    });
  });
  test("the draft's password wins over everything", () => {
    const items = [login("g", "https://app.site.com", "alice", "gen")];
    expect(
      planSave({
        pageUrl: page,
        username: "alice",
        password: "gen",
        items,
        draft: { id: "dr", password: "gen" },
      }),
    ).toEqual({ kind: "draft", id: "dr" });
  });
  test("passwords are compared exactly (spaces, unicode)", () => {
    const items = [login("h", "https://app.site.com", "alice", "pässwörd ")];
    expect(
      planSave({ pageUrl: page, username: "alice", password: "pässwörd", items, draft: null }).kind,
    ).toBe("update");
  });
  test("a non-web page never saves", () => {
    expect(
      planSave({
        pageUrl: "chrome://settings",
        username: "a",
        password: "b",
        items: [],
        draft: null,
      }),
    ).toEqual({ kind: "none" });
  });
});

describe("helpers", () => {
  test("saveUri drops query and fragment, keeps port and path", () => {
    expect(saveUri("http://site.localhost:18790/login.html?x=1#y")).toBe(
      "http://site.localhost:18790/login.html",
    );
    expect(saveUri("ftp://x")).toBeNull();
  });
  test("newLoginPayload", () => {
    expect(
      newLoginPayload({
        name: "app.site.com",
        pageUrl: page,
        username: null,
        password: "p q",
        match: "host",
      }),
    ).toEqual({
      schemaVersion: 1,
      type: "login",
      name: "app.site.com",
      favorite: false,
      login: { password: "p q", uris: [{ uri: "https://app.site.com/login", match: "host" }] },
      passwordHistory: [],
    });
  });
  test("sameUsername trims and folds case; empty never matches", () => {
    expect(sameUsername(" A@b.c", "a@B.c ")).toBe(true);
    expect(sameUsername("", "")).toBe(false);
    expect(sameUsername(null, "a")).toBe(false);
  });
});
