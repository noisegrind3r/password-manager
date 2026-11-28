import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { decodeHtmlEntities, ImportFormatError, parseLastPassCsv } from "../src/index";

const fixture = readFileSync(new URL("./fixtures/lastpass.csv", import.meta.url), "utf8");
const opts = { defaultUriMatch: "domain" as const, untitledName: "Без названия" };

describe("decodeHtmlEntities", () => {
  test("decodes named and numeric entities and leaves unknown ones", () => {
    expect(decodeHtmlEntities("a &amp; b &lt;c&gt; &quot;d&quot; &#39;e&#39; &#x41; &bogus;")).toBe(
      "a & b <c> \"d\" 'e' A &bogus;",
    );
  });
});

describe("parseLastPassCsv", () => {
  const result = parseLastPassCsv(fixture, opts);
  const byLine = (line: number) => result.entries.find((e) => e.line === line);

  test("maps a login with entities, a multiline note, a nested folder and favorite", () => {
    expect(byLine(2)).toEqual({
      line: 2,
      folderName: "Work/Email",
      payload: {
        schemaVersion: 1,
        type: "login",
        name: "Mail",
        favorite: true,
        notes: "line one\r\nline two",
        login: {
          username: "alice",
          password: "p@ss&word",
          uris: [{ uri: "https://mail.example.com/login", match: "domain" }],
        },
        passwordHistory: [],
      },
    });
  });

  test("maps http://sn to a secure note with extra as notes", () => {
    expect(byLine(3)).toEqual({
      line: 3,
      folderName: "Work",
      payload: {
        schemaVersion: 1,
        type: "note",
        name: "DB notes",
        favorite: false,
        notes: "NoteType:Server\r\nHostname:db1",
      },
    });
  });

  test("an empty name falls back to the URL host, then to the untitled name", () => {
    expect(byLine(4)?.payload.name).toBe("bank.example.org");
    const login4 = byLine(4)?.payload;
    expect(login4?.type === "login" && login4.login.totp).toBe("JBSWY3DPEHPK3PXP");
    expect(byLine(5)?.payload.name).toBe("Без названия");
    const login5 = byLine(5)?.payload;
    expect(login5?.type === "login" && login5.login.uris).toEqual([]);
  });

  test("handles quotes, commas, entities in the name and keeps the Shared- prefix", () => {
    const entry = byLine(6);
    expect(entry?.payload.name).toBe("Shop <EU>");
    expect(entry?.folderName).toBe("Shared-Family");
    expect(entry?.payload.type === "login" && entry.payload.login.password).toBe('a,b "quoted"');
  });

  test("reports a too-long name with its record number and does not import it", () => {
    expect(result.errors).toEqual([{ line: 8, reason: "name_too_long" }]);
    expect(byLine(8)).toBeUndefined();
    expect(result.entries.map((e) => e.line)).toEqual([2, 3, 4, 5, 6]);
  });

  test("accepts reordered and extra columns", () => {
    const text =
      "fav,name,extra,grouping,totp,password,username,url,extra2\n1,X,,,,pw,u,https://x.test,zz\n";
    const parsed = parseLastPassCsv(text, opts);
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries[0]?.payload).toMatchObject({ name: "X", favorite: true });
  });

  test("an empty grouping means no folder; empty optional fields are omitted", () => {
    const text = "url,username,password,totp,extra,name,grouping,fav\nhttps://x.test,,,,,X,,0\n";
    const [entry] = parseLastPassCsv(text, opts).entries;
    expect(entry?.folderName).toBeNull();
    expect(entry?.payload).toEqual({
      schemaVersion: 1,
      type: "login",
      name: "X",
      favorite: false,
      login: { uris: [{ uri: "https://x.test", match: "domain" }] },
      passwordHistory: [],
    });
  });

  test("a file without the LastPass columns is rejected as a whole", () => {
    expect(() => parseLastPassCsv("name,login\nA,b\n", opts)).toThrow(ImportFormatError);
    expect(() => parseLastPassCsv("", opts)).toThrow(ImportFormatError);
  });

  test("uses the defaultUriMatch it is given", () => {
    const text = "url,username,password,totp,extra,name,grouping,fav\nhttps://x.test,,,,,X,,0\n";
    const [entry] = parseLastPassCsv(text, { ...opts, defaultUriMatch: "host" }).entries;
    expect(entry?.payload.type === "login" && entry.payload.login.uris[0]?.match).toBe("host");
  });

  test("a small file whose values contain semicolons and tabs still parses as comma-separated", () => {
    const text =
      "url,username,password,totp,extra,name,grouping,fav\n" +
      'https://x.test,u,"p;w\tx",,"a;b\tc",X,,0\n' +
      'https://y.test,v,"q;1",,"n;\t2",Y,,1\n';
    const parsed = parseLastPassCsv(text, opts);
    expect(parsed.errors).toEqual([]);
    expect(parsed.entries).toHaveLength(2);
    const first = parsed.entries[0]?.payload;
    expect(first?.type === "login" && first.login.password).toBe("p;w\tx");
    expect(first?.notes).toBe("a;b\tc");
    expect(parsed.entries[1]?.payload.name).toBe("Y");
  });

  test("maps an over-long notes field and an over-long password to their reasons", () => {
    const head = "url,username,password,totp,extra,name,grouping,fav\n";
    const longNotes = `https://x.test,u,pw,,${"n".repeat(10_001)},X,,0\n`;
    expect(parseLastPassCsv(head + longNotes, opts).errors).toEqual([
      { line: 2, reason: "notes_too_long" },
    ]);
    const longPassword = `https://x.test,u,${"p".repeat(1001)},,,X,,0\n`;
    expect(parseLastPassCsv(head + longPassword, opts).errors).toEqual([
      { line: 2, reason: "field_too_long" },
    ]);
  });

  test("an unterminated quote throws instead of swallowing later rows", () => {
    const text =
      "url,username,password,totp,extra,name,grouping,fav\n" +
      "https://a.test,u,p,,,A,,0\n" +
      'https://b.test,u,"oops start,,,B,,0\n' +
      "https://c.test,u,p,,,C,,0\n";
    expect(() => parseLastPassCsv(text, opts)).toThrow(ImportFormatError);
  });

  test("normalises backslash folders, drops empty segments and rejects a too-long folder", () => {
    const head = "url,username,password,totp,extra,name,grouping,fav\n";
    const ok = parseLastPassCsv(`${head}https://x.test,u,p,,,X,A\\B,0\n`, opts);
    expect(ok.entries[0]?.folderName).toBe("A/B");
    const long = parseLastPassCsv(`${head}https://x.test,u,p,,,X,${"f".repeat(501)},0\n`, opts);
    expect(long.entries).toEqual([]);
    expect(long.errors).toEqual([{ line: 2, reason: "field_too_long" }]);
  });

  test("a bare http:// or https:// URL is the LastPass placeholder for no URL", () => {
    const head = "url,username,password,totp,extra,name,grouping,fav\n";
    const parsed = parseLastPassCsv(`${head}http://,u,p,,,X,,0\nhttps://,u,p,,,Y,,0\n`, opts);
    expect(parsed.errors).toEqual([]);
    for (const e of parsed.entries) {
      expect(e.payload.type === "login" && e.payload.login.uris).toEqual([]);
    }
  });
});
