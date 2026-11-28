import { describe, expect, test } from "vitest";
import {
  type ExportSnapshot,
  findDuplicates,
  type ImportEntry,
  type ItemPayload,
  parseLastPassCsv,
  registrableDomain,
  toLastPassCsv,
  toPlainJson,
} from "../src/index";

const login = (name: string, username: string | undefined, uri?: string): ItemPayload => ({
  schemaVersion: 1,
  type: "login",
  name,
  favorite: false,
  login: {
    ...(username === undefined ? {} : { username }),
    password: "pw",
    uris: uri ? [{ uri, match: "domain" }] : [],
  },
  passwordHistory: [],
});
const note = (name: string): ItemPayload => ({
  schemaVersion: 1,
  type: "note",
  name,
  favorite: false,
  notes: "n",
});
const entry = (payload: ItemPayload, line: number): ImportEntry => ({
  payload,
  folderName: null,
  line,
});

describe("registrableDomain", () => {
  test("uses eTLD+1, and the host for IPs and localhost", () => {
    expect(registrableDomain("https://pgadmin-prod.site.com/x")).toBe("site.com");
    expect(registrableDomain("https://a.b.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomain("http://192.168.1.10:8080")).toBe("192.168.1.10");
    expect(registrableDomain("http://localhost:3000")).toBe("localhost");
    expect(registrableDomain("not a url")).toBeNull();
  });
});

describe("findDuplicates", () => {
  test("matches eTLD+1 and username case-insensitively against the vault and earlier rows", () => {
    const existing = [login("Old", "Alice", "https://mail.example.com")];
    const entries = [
      entry(login("A", "alice", "https://www.example.com/login"), 2), // dup of vault
      entry(login("B", "bob", "https://example.com"), 3), // new
      entry(login("C", "BOB", "https://x.example.com"), 4), // dup of row 3
      entry(login("D", undefined, "https://example.com"), 5), // no username: never a dup
      entry(login("E", "bob", undefined), 6), // no URI: never a dup
      entry(note("N"), 7),
      entry(note("N"), 8), // notes are never dups
    ];
    expect(findDuplicates(entries, existing)).toEqual(new Set([0, 2]));
  });
});

const snapshot: ExportSnapshot = {
  folders: [
    { id: "f1", name: "Work/Email" },
    { id: "f2", name: "Shared-Family" },
  ],
  items: [
    {
      folderId: "f1",
      payload: {
        ...login("Mail", "alice", "https://mail.example.com"),
        favorite: true,
        notes: 'multi\nline, "quoted"',
      },
    },
    { folderId: "f2", payload: note("Wi-Fi") },
    {
      folderId: null,
      payload: {
        schemaVersion: 1,
        type: "login",
        name: "Two URIs",
        favorite: false,
        login: {
          username: "u",
          password: "p",
          totp: "JBSWY3DPEHPK3PXP",
          uris: [
            { uri: "https://a.test", match: "host" },
            { uri: "https://b.test", match: "domain" },
          ],
        },
        passwordHistory: [{ password: "older", changedAt: "2026-01-01T00:00:00.000Z" }],
      },
    },
  ],
};

describe("toLastPassCsv", () => {
  test("round-trips through parseLastPassCsv with folders, notes, favorites and the first URI", () => {
    const csv = toLastPassCsv(snapshot);
    expect(csv.split("\r\n")[0]).toBe("url,username,password,totp,extra,name,grouping,fav");
    const parsed = parseLastPassCsv(csv, { defaultUriMatch: "domain", untitledName: "x" });
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries.map((e) => [e.payload.name, e.folderName, e.payload.favorite])).toEqual([
      ["Mail", "Work/Email", true],
      ["Wi-Fi", "Shared-Family", false],
      ["Two URIs", null, false],
    ]);
    expect(parsed.entries[0]?.payload.notes).toBe('multi\nline, "quoted"');
    expect(parsed.entries[1]?.payload.type).toBe("note");
    const two = parsed.entries[2]?.payload;
    expect(two?.type === "login" && two.login.uris.map((u) => u.uri)).toEqual(["https://a.test"]);
    expect(two?.type === "login" && two.login.totp).toBe("JBSWY3DPEHPK3PXP");
  });
});

describe("toLastPassCsv entities", () => {
  test("values containing HTML-like text survive a round trip exactly", () => {
    const payload: ItemPayload = {
      schemaVersion: 1,
      type: "login",
      name: "A &amp; <b>",
      favorite: false,
      notes: "&nbsp; &lt;div&gt;",
      login: { password: "p&amp;ss<x>", uris: [] },
      passwordHistory: [],
    };
    const csv = toLastPassCsv({ folders: [], items: [{ folderId: null, payload }] });
    const parsed = parseLastPassCsv(csv, { defaultUriMatch: "domain", untitledName: "x" });
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries[0]?.payload).toEqual(payload);
  });
});

describe("toPlainJson", () => {
  test("keeps everything, including password history and all URIs", () => {
    const json = JSON.parse(toPlainJson(snapshot, "2026-11-28T10:00:00.000Z"));
    expect(json).toEqual({
      format: "pm-plain",
      version: 1,
      exportedAt: "2026-11-28T10:00:00.000Z",
      ...snapshot,
    });
  });
});
