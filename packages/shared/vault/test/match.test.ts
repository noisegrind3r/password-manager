import { describe, expect, test } from "vitest";
import {
  frameAccepts,
  hotkeyChoice,
  type ItemPayload,
  matchItems,
  parseItemUri,
} from "../src/index";

const login = (
  name: string,
  uris: { uri: string; match: "domain" | "host" | "exact" | "never" }[],
  favorite = false,
): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name,
  favorite,
  login: { username: "u", password: "p", uris },
  passwordHistory: [],
});
const items = (...entries: [string, ItemPayload][]) =>
  entries.map(([id, payload]) => ({ id, payload }));
const ids = (list: { id: string }[]) => list.map((m) => m.id);

describe("parseItemUri", () => {
  test("adds https:// to scheme-less URIs and rejects garbage", () => {
    expect(parseItemUri("example.com/login")?.href).toBe("https://example.com/login");
    expect(parseItemUri("http://x.test")?.protocol).toBe("http:");
    expect(parseItemUri("")).toBeNull();
    expect(parseItemUri("http://")).toBeNull();
  });
});

describe("matchItems", () => {
  const vault = items(
    ["stage", login("pgAdmin stage", [{ uri: "https://pgadmin-stage.site.com", match: "domain" }])],
    ["prod", login("pgAdmin prod", [{ uri: "https://pgadmin-prod.site.com", match: "domain" }])],
  );

  test("each pgadmin host sees its own record first and the other under the domain", () => {
    const stage = matchItems("https://pgadmin-stage.site.com/login", vault);
    expect(ids(stage.thisSite)).toEqual(["stage"]);
    expect(ids(stage.sameDomain)).toEqual(["prod"]);
    expect(stage.domain).toBe("site.com");
    const prod = matchItems("https://pgadmin-prod.site.com/", vault);
    expect(ids(prod.thisSite)).toEqual(["prod"]);
    expect(ids(prod.sameDomain)).toEqual(["stage"]);
  });

  test("host mode needs the same host and, when given, the same port", () => {
    const v = items(
      ["h", login("H", [{ uri: "https://a.example.com", match: "host" }])],
      ["p", login("P", [{ uri: "http://localhost:3000", match: "host" }])],
    );
    expect(ids(matchItems("https://a.example.com/x", v).thisSite)).toEqual(["h"]);
    expect(ids(matchItems("https://b.example.com/x", v).thisSite)).toEqual([]);
    expect(ids(matchItems("https://b.example.com/x", v).sameDomain)).toEqual([]);
    expect(ids(matchItems("http://localhost:3000/", v).thisSite)).toEqual(["p"]);
    expect(ids(matchItems("http://localhost:4000/", v).thisSite)).toEqual([]);
  });

  test("exact mode compares origin and path, ignoring query and fragment", () => {
    const v = items(["e", login("E", [{ uri: "https://x.test/login?a=1", match: "exact" }])]);
    expect(ids(matchItems("https://x.test/login?b=2#f", v).thisSite)).toEqual(["e"]);
    expect(ids(matchItems("https://x.test/other", v).thisSite)).toEqual([]);
  });

  test("never mode, notes, IPs and non-http pages", () => {
    const v = items(
      ["n", login("N", [{ uri: "https://x.test", match: "never" }])],
      ["ip", login("IP", [{ uri: "http://192.168.1.10:8080", match: "domain" }])],
      ["note", { schemaVersion: 1, type: "note", name: "Note", favorite: false }],
    );
    expect(ids(matchItems("https://x.test/", v).thisSite)).toEqual([]);
    expect(ids(matchItems("http://192.168.1.10:8080/", v).thisSite)).toEqual(["ip"]);
    expect(matchItems("chrome://settings", v)).toEqual({
      thisSite: [],
      sameDomain: [],
      domain: null,
    });
    expect(matchItems("file:///C:/a.html", v).thisSite).toEqual([]);
  });

  test("a record with several URIs takes its best group and remembers that URI", () => {
    const v = items([
      "multi",
      login("Multi", [
        { uri: "https://other.site.com", match: "domain" },
        { uri: "https://www.site.com", match: "host" },
      ]),
    ]);
    const r = matchItems("https://www.site.com/", v);
    expect(ids(r.thisSite)).toEqual(["multi"]);
    expect(r.thisSite[0]?.uri).toEqual({ uri: "https://www.site.com", match: "host" });
    expect(r.sameDomain).toEqual([]);
  });

  test("favorites first, then by name in Russian collation", () => {
    const v = items(
      ["b", login("Банк", [{ uri: "https://x.test", match: "domain" }])],
      ["a", login("Альфа", [{ uri: "https://x.test", match: "domain" }])],
      ["z", login("Яндекс", [{ uri: "https://x.test", match: "domain" }], true)],
    );
    expect(ids(matchItems("https://x.test/", v).thisSite)).toEqual(["z", "a", "b"]);
  });
});

describe("hotkeyChoice", () => {
  const m = (id: string) => ({
    id,
    name: id,
    favorite: false,
    uri: { uri: "https://x.test", match: "domain" as const },
  });
  test("fills only when the first non-empty group has exactly one record", () => {
    expect(
      hotkeyChoice({ thisSite: [m("a")], sameDomain: [m("b"), m("c")], domain: "x.test" }),
    ).toEqual({ kind: "fill", match: m("a") });
    expect(hotkeyChoice({ thisSite: [], sameDomain: [m("b")], domain: "x.test" })).toEqual({
      kind: "fill",
      match: m("b"),
    });
    expect(hotkeyChoice({ thisSite: [m("a"), m("b")], sameDomain: [], domain: "x.test" })).toEqual({
      kind: "choose",
    });
    expect(hotkeyChoice({ thisSite: [], sameDomain: [], domain: null })).toEqual({ kind: "none" });
  });
});

describe("frameAccepts", () => {
  test("checks the origin by the URI's mode and refuses an https→http downgrade", () => {
    expect(
      frameAccepts("https://login.site.com", { uri: "https://www.site.com", match: "domain" }),
    ).toBe(true);
    expect(frameAccepts("https://evil.com", { uri: "https://www.site.com", match: "domain" })).toBe(
      false,
    );
    expect(
      frameAccepts("http://www.site.com", { uri: "https://www.site.com", match: "domain" }),
    ).toBe(false);
    expect(
      frameAccepts("https://www.site.com", { uri: "http://www.site.com", match: "domain" }),
    ).toBe(true);
    expect(frameAccepts("https://a.site.com", { uri: "https://b.site.com", match: "host" })).toBe(
      false,
    );
    expect(
      frameAccepts("http://localhost:3000", { uri: "http://localhost:3000/x", match: "host" }),
    ).toBe(true);
    expect(
      frameAccepts("http://localhost:4000", { uri: "http://localhost:3000/x", match: "host" }),
    ).toBe(false);
    expect(frameAccepts("https://x.test", { uri: "https://x.test/login", match: "exact" })).toBe(
      true,
    );
    expect(frameAccepts("null", { uri: "https://x.test", match: "domain" })).toBe(false);
  });
});

describe("frameAccepts and matchItems hardening", () => {
  const dom = (uri: string) => ({ uri, match: "domain" as const });
  test("private suffixes are separate sites", () => {
    expect(frameAccepts("https://attacker.github.io", dom("https://myapp.github.io"))).toBe(false);
    expect(frameAccepts("https://x.herokuapp.com", dom("https://y.herokuapp.com"))).toBe(false);
    expect(frameAccepts("https://login.myapp.github.io", dom("https://myapp.github.io"))).toBe(
      true,
    );
    const v = items(["g", login("G", [{ uri: "https://myapp.github.io", match: "domain" }])]);
    const r = matchItems("https://attacker.github.io/", v);
    expect(ids(r.thisSite)).toEqual([]);
    expect(ids(r.sameDomain)).toEqual([]);
  });
  test("ports must match in every mode", () => {
    expect(frameAccepts("https://site.com:8443", dom("https://site.com"))).toBe(false);
    expect(frameAccepts("http://localhost:9999", dom("http://localhost:3000"))).toBe(false);
    expect(frameAccepts("https://site.com:8443", { uri: "https://site.com", match: "host" })).toBe(
      false,
    );
    expect(frameAccepts("https://site.com", dom("http://site.com"))).toBe(true);
    const v = items(["s", login("S", [{ uri: "site.com", match: "domain" }])]);
    const r = matchItems("https://site.com:8443/", v);
    expect(ids(r.thisSite)).toEqual([]);
    expect(ids(r.sameDomain)).toEqual([]);
  });
  test("case, lookalikes and IPs", () => {
    expect(frameAccepts("https://SITE.com", dom("https://site.com"))).toBe(true);
    expect(frameAccepts("https://evilsite.com", dom("https://site.com"))).toBe(false);
    expect(frameAccepts("https://site.com.evil.com", dom("https://site.com"))).toBe(false);
    expect(frameAccepts("http://10.0.0.1", dom("http://10.0.0.1"))).toBe(true);
    expect(frameAccepts("http://10.0.0.2", dom("http://10.0.0.1"))).toBe(false);
  });
  test("ranking follows the fill gate's scheme rule", () => {
    const bare = items(["b", login("B", [{ uri: "intranet.test", match: "domain" }])]);
    const onHttp = matchItems("http://intranet.test/", bare);
    expect(ids(onHttp.thisSite)).toEqual([]);
    expect(ids(onHttp.sameDomain)).toEqual([]);
    const plain = items(["p", login("P", [{ uri: "http://intranet.test", match: "domain" }])]);
    expect(ids(matchItems("https://intranet.test/", plain).thisSite)).toEqual(["p"]);
    expect(ids(matchItems("http://intranet.test/", plain).thisSite)).toEqual(["p"]);
  });
});
